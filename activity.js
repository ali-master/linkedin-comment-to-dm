import { LinkifyIt } from 'linkify-it';
import { readRows, commentSelectors, extractComments, inPost } from './linkedin-content.js';
import { database } from './queue.js';
import { postKeyOf, validPosts } from './campaigns.js';

const linkify = new LinkifyIt({ fuzzyLink: true, fuzzyEmail: false });

function linksFor({ text, links = [] }) {
  const ranges = [];
  for (const { start, end, href } of links) {
    if (start >= end) continue;
    let url = URL.parse(href);
    if (url && /(^|\.)linkedin\.com$/i.test(url.hostname) && /^\/(?:safety\/go|redir\/redirect)\/?$/.test(url.pathname)) {
      url = URL.parse(url.searchParams.get('url'));
    }
    if (url && ['https:', 'http:'].includes(url.protocol)) ranges.push({ start, end, href: url.href });
  }
  // Prefer the actual anchor destination when its label is itself a short URL.
  for (const hit of linkify.match((text || '').replace(/[،؛؟]/g, ' ')) || []) {
    if (links.some(link => hit.index < link.end && hit.lastIndex > link.start)) continue;
    const url = URL.parse(hit.schema ? hit.url : 'https://' + hit.raw);
    if (url && ['https:', 'http:'].includes(url.protocol)) {
      ranges.push({ start: hit.index, end: hit.lastIndex, href: url.href });
    }
  }
  return ranges.sort((a, b) => a.start - b.start);
}

let initialized = false;
function tables() {
  const db = database();
  if (initialized) return db;
  db.exec('CREATE TABLE IF NOT EXISTS activity (owner TEXT, id TEXT, details TEXT, synced INTEGER, PRIMARY KEY(owner,id));' +
    'CREATE TABLE IF NOT EXISTS comments (owner TEXT, post TEXT, uid TEXT, name TEXT, slug TEXT, body TEXT, PRIMARY KEY(owner,post,uid));' +
    'CREATE INDEX IF NOT EXISTS by_author ON comments(owner,slug)');
  const columns = db.query('PRAGMA table_info(comments)').all().map(column => column.name);
  if (!columns.includes('parent_uid')) db.exec('ALTER TABLE comments ADD COLUMN parent_uid TEXT');
  if (!columns.includes('links')) db.exec('ALTER TABLE comments ADD COLUMN links TEXT');
  initialized = true;
  return db;
}

function activeCampaigns(posts = []) {
  return posts.filter(p => p.active !== false && validPosts([p]));
}

function report(owner, campaigns) {
  const ids = activeCampaigns(campaigns).map(p => postKeyOf(p.url));
  if (!owner || !ids.length) return { posts: [], unique: 0 };
  const db = tables();
  const allowed = JSON.stringify(ids);
  const posts = db.query('SELECT details,synced FROM activity WHERE owner=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id DESC')
    .all(owner, allowed).map(row => ({ ...JSON.parse(row.details), synced: row.synced }));
  const unique = db.query('SELECT count(DISTINCT slug) AS n FROM comments WHERE owner=? AND slug<>owner AND post IN (SELECT value FROM json_each(?))')
    .get(owner, allowed).n;
  return { posts, unique };
}

function listComments(owner, id, offset) {
  const rows = tables().query('SELECT uid AS id,parent_uid AS parentId,name,slug,body,links FROM comments WHERE owner=? AND post=? ORDER BY rowid LIMIT 50 OFFSET ?')
    .all(owner, id, offset);
  return rows.map(row => ({ ...row, links: row.links ? JSON.parse(row.links) : [], mine: row.slug === owner }));
}

function savePost(owner, post, items) {
  const db = tables();
  const insert = db.query('INSERT INTO comments(owner,post,uid,name,slug,body,parent_uid,links) VALUES(?,?,?,?,?,?,?,?) ' +
    'ON CONFLICT(owner,post,uid) DO UPDATE SET name=excluded.name,slug=excluded.slug,body=excluded.body,links=excluded.links,' +
    'parent_uid=COALESCE(excluded.parent_uid,comments.parent_uid)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const partial = post.total == null || items.length !== post.total;
    // Keep previously seen comments when LinkedIn returns a truncated page.
    if (!partial) db.query('DELETE FROM comments WHERE owner=? AND post=?').run(owner, post.id);
    for (const c of items) {
      insert.run(owner, post.id, c.id || JSON.stringify([c.slug, c.text]), c.name, c.slug, c.text, c.parentId || null, JSON.stringify(linksFor(c)));
    }
    const counts = db.query('SELECT count(*) AS loaded,count(*) FILTER (WHERE slug=owner) AS mine FROM comments WHERE owner=? AND post=?')
      .get(owner, post.id);
    db.query('INSERT OR REPLACE INTO activity VALUES(?,?,?,?)')
      .run(owner, post.id, JSON.stringify({ ...post, links: linksFor(post), ...counts, partial }), Date.now());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function checkSession(page) {
  if (/\/(login|checkpoint|authwall|uas\/login)/.test(page.url())) throw new Error('SESSION_EXPIRED');
}

async function visitCampaign(page, campaign) {
  if (campaign.active === false || !validPosts([campaign])) throw new Error('unapproved_campaign');
  await page.goto(campaign.url, { waitUntil: 'domcontentloaded' });
  checkSession(page);
  await page.locator(inPost(page, commentSelectors.comment)).first().waitFor({ state: 'attached', timeout: 6500 }).catch(() => {});
  checkSession(page);
  if (postKeyOf(page.url()) !== postKeyOf(campaign.url) || !validPosts([{ ...campaign, url: page.url() }])) {
    throw new Error('post_redirect');
  }
}

// Reuse the open campaign page. Never visit the profile feed to look up metrics.
async function saveSnapshot(page, owner, campaign, items) {
  const id = postKeyOf(campaign.url);
  if (!/^\d{19}$/.test(id)) return;
  const anchor = page.locator('main a[href*="/analytics/post-summary/"][href*="' + id + '"]');
  const [card] = await anchor.first().evaluateAll(readRows, { posts: true });
  const previous = tables().query('SELECT details FROM activity WHERE owner=? AND id=?').get(owner, id);
  const prior = previous ? JSON.parse(previous.details) : {};
  const details = card?.id === id ? card : { total: null };
  savePost(owner, { ...prior, ...details, id, url: campaign.url,
    text: details.text || prior.text || campaign.title || '', links: details.text ? details.links : prior.links }, items);
}

async function collect(page) {
  const nodes = page.locator(inPost(page, commentSelectors.comment));
  const expand = page.locator(inPost(page, 'button,[role="button"]')).and(page.getByRole('button', { name: /^(see previous replies|view (?:\d+ )?more replies|load more comments|show more comments|voir les réponses précédentes|voir plus de commentaires|charger plus de commentaires)$/i }));
  const result = new Map();
  let idle = 0;
  for (let round = 0; round < 40 && idle < 2; round++) {
    const before = result.size;
    for (const c of await extractComments(page, true)) {
      if (c.text || c.slug) result.set(c.id || JSON.stringify([c.slug, c.text]), c);
    }
    const n = await nodes.count();
    if (!n) break;
    if (await expand.first().isVisible()) {
      await expand.first().click({ timeout: 2000 }).catch(() => {});
    } else {
      await nodes.last().evaluate(el => el.scrollIntoView({ block: 'start' }));
    }
    await nodes.nth(n).waitFor({ state: 'attached', timeout: 3400 }).catch(() => {});
    idle = result.size === before ? idle + 1 : 0;
  }
  checkSession(page);
  return [...result.values()];
}

async function syncActivity(context, owner, campaigns, progress) {
  const posts = activeCampaigns(campaigns);
  progress.total = posts.length;
  if (!posts.length) return;
  const page = await context.newPage();
  try {
    for (const post of posts) {
      try {
        await visitCampaign(page, post);
        await saveSnapshot(page, owner, post, await collect(page));
        progress.done++;
      } catch (e) {
        if (e.message === 'SESSION_EXPIRED') throw e;
        progress.failed++;
      }
    }
  } finally { await page.close().catch(() => {}); }
}

export { activeCampaigns, report, listComments, syncActivity, savePost, visitCampaign, saveSnapshot };
