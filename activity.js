import { database } from './queue.js';
import { SEL, extractComments } from './bot.js';

const analytics = 'main a[href*="/analytics/post-summary/"]';
const limit = 12;

let initialized = false;
function tables() {
  const db = database();
  if (initialized) return db;
  db.exec('CREATE TABLE IF NOT EXISTS activity (owner TEXT, id TEXT, details TEXT, synced INTEGER, PRIMARY KEY(owner,id));' +
    'CREATE TABLE IF NOT EXISTS comments (owner TEXT, post TEXT, uid TEXT, name TEXT, slug TEXT, body TEXT, PRIMARY KEY(owner,post,uid));' +
    'CREATE INDEX IF NOT EXISTS by_author ON comments(owner,slug)');
  if (!db.query('PRAGMA table_info(comments)').all().some(column => column.name === 'parent_uid')) {
    db.exec('ALTER TABLE comments ADD COLUMN parent_uid TEXT');
  }
  initialized = true;
  return db;
}

function report(owner) {
  if (!owner) return { posts: [], unique: 0 };
  const db = tables();
  const posts = db.query('SELECT details,synced FROM activity WHERE owner=? ORDER BY id DESC').all(owner)
    .map(row => ({ ...JSON.parse(row.details), synced: row.synced }));
  const unique = db.query('SELECT count(DISTINCT slug) AS n FROM comments WHERE owner=? AND slug<>owner').get(owner).n;
  return { posts, unique };
}

function listComments(owner, id, offset) {
  const rows = tables().query('SELECT uid AS id,parent_uid AS parentId,name,slug,body FROM comments WHERE owner=? AND post=? ORDER BY rowid LIMIT 50 OFFSET ?')
    .all(owner, id, offset);
  return rows.map(row => ({ ...row, mine: row.slug === owner }));
}

function savePost(owner, post, items) {
  const db = tables();
  const insert = db.query('INSERT INTO comments(owner,post,uid,name,slug,body,parent_uid) VALUES(?,?,?,?,?,?,?) ' +
    'ON CONFLICT(owner,post,uid) DO UPDATE SET name=excluded.name,slug=excluded.slug,body=excluded.body,' +
    'parent_uid=COALESCE(excluded.parent_uid,comments.parent_uid)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const partial = post.total == null || items.length < post.total;
    // Keep previously seen comments when LinkedIn returns a truncated page.
    if (!partial) db.query('DELETE FROM comments WHERE owner=? AND post=?').run(owner, post.id);
    for (const c of items) {
      insert.run(owner, post.id, c.id || JSON.stringify([c.slug, c.text]), c.name, c.slug, c.text, c.parentId || null);
    }
    const counts = db.query('SELECT count(*) AS loaded,count(*) FILTER (WHERE slug=owner) AS mine FROM comments WHERE owner=? AND post=?')
      .get(owner, post.id);
    db.query('INSERT OR REPLACE INTO activity VALUES(?,?,?,?)')
      .run(owner, post.id, JSON.stringify({ ...post, ...counts, partial }), Date.now());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

async function cards(page) {
  return page.locator(analytics).evaluateAll(anchors => {
    const results = [];
    for (const anchor of anchors) {
      const row = anchor.closest('[role="listitem"],article,[data-urn*="activity:"]');
      const id = decodeURIComponent(anchor.pathname).match(/activity:(\d{19})/)?.[1];
      if (!id || !row || results.some(p => p.id === id)) continue;
      const body = row.querySelector('[data-testid="expandable-text-box"],.update-components-text');
      const metric = icon => {
        const symbol = row.querySelector('svg[id^="' + icon + '"]') ||
          (icon === 'thumbs-up-' && row.querySelector('svg[id*="-consumption-feed-compact"]'));
        const control = symbol && symbol.closest('button,[role="button"]');
        if (!control) return null;
        const value = control.innerText.trim().split('\n')[0].replace(/[,\s\u202f]/g, '');
        return /^\d*$/.test(value) ? Number(value) : null;
      };
      const views = row.innerText.match(/([\d,.\u202f ]+)\s+impressions?\b/i)?.[1];
      const text = body?.innerText.replace(/…\s*(more|voir plus)\s*$/i, '').trim() || '';
      results.push({ id, url: 'https://www.linkedin.com/feed/update/urn:li:activity:' + id + '/',
        text, impressions: views ? Number(views.replace(/\D/g, '')) : null,
        reactions: metric('thumbs-up-'), total: metric('comment-'), reposts: metric('repost-') });
    }
    return results;
  });
}

function checkSession(page) {
  if (/\/(login|checkpoint|authwall|uas\/login)/.test(page.url())) throw new Error('session_expired');
}

async function discover(page, owner, older) {
  await page.goto('https://www.linkedin.com/in/' + encodeURIComponent(owner) + '/recent-activity/all/', { waitUntil: 'domcontentloaded' });
  checkSession(page);
  await page.locator(analytics).first().waitFor({ state: 'attached', timeout: 12000 }).catch(() => {});
  checkSession(page);
  if (decodeURIComponent(new URL(page.url()).pathname.split('/')[2]) !== owner) throw new Error('wrong_profile');
  const seen = new Set(older ? report(owner).posts.map(post => post.id) : []);
  const posts = new Map();
  const feed = page.locator('main [role="listitem"],main article');
  for (let i = 0; i < (older ? 16 : 3); i++) {
    for (const post of await cards(page)) {
      if (!seen.has(post.id)) posts.set(post.id, post);
    }
    if (posts.size >= limit || (i >= 1 && posts.size && !older)) break;
    const count = await feed.count();
    if (!count) break;
    await feed.last().evaluate(el => el.scrollIntoView({ block: 'start' }));
    const more = page.getByRole('button', { name: /^(show more (results|posts)|voir plus de résultats)$/i }).first();
    if (await more.isVisible()) await more.click({ timeout: 2000 }).catch(() => {});
    const grew = await feed.nth(count).waitFor({ state: 'attached', timeout: 3500 }).then(() => true, () => false);
    if (!grew) break;
  }
  if (!posts.size && !older) throw new Error('no_posts');
  return [...posts.values()].slice(0, limit);
}

async function collect(page, post) {
  await page.goto(post.url, { waitUntil: 'domcontentloaded' });
  checkSession(page);
  const nodes = page.locator(SEL.comment);
  await nodes.first().waitFor({ state: 'attached', timeout: 7500 }).catch(() => {});
  checkSession(page);
  const expand = page.getByRole('button', { name: /^(see previous replies|view (?:\d+ )?more replies|load more comments|show more comments|voir les réponses précédentes|voir plus de commentaires|charger plus de commentaires)$/i });
  const result = new Map();
  let idle = 0;
  for (let round = 0; round < 40 && idle < 2; round++) {
    const before = result.size;
    for (const c of await extractComments(page, true)) {
      if (c.text || c.slug) result.set(c.id || JSON.stringify([c.slug, c.text]), c);
    }
    if (post.total && result.size >= post.total) break;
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

async function syncActivity(context, owner, older, progress) {
  const page = await context.newPage();
  try {
    const posts = await discover(page, owner, older);
    progress.total = posts.length;
    for (const post of posts) {
      try {
        const items = post.total === 0 ? [] : await collect(page, post);
        savePost(owner, post, items);
        progress.done++;
      } catch (e) {
        if (e.message === 'session_expired') throw e;
        progress.failed++;
      }
    }
  } finally { await page.close().catch(() => {}); }
}

export { report, listComments, syncActivity, savePost };
