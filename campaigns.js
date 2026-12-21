function postKeyOf(url) {
  const parsed = new URL(url);
  return parsed.pathname.match(/\d{19}/)?.[0] || url;
}

function isPostUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password &&
      ['www.linkedin.com', 'linkedin.com'].includes(url.hostname) &&
      /^\/(posts|feed\/update)\/[^/]+\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

// Public share links can use a different ID than the activity in the dashboard.
async function resolvePostUrl(value, options, request) {
  let url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const short = url.hostname === 'lnkd.in' && /^\/(?:p\/)?[\w-]{4,80}\/?$/.test(url.pathname);
  if (short) {
    const response = await request(url.origin + url.pathname, options);
    await response.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status)) return null;
    url = URL.parse(response.headers.get('location'));
  }
  // Never follow an arbitrary redirect or forward tracking parameters.
  if (!url || !isPostUrl(url.href)) return null;
  const alias = /(?:share|ugcPost)[:-]\d{19}/i.test(url.pathname);
  if (!short && !alias) return value;
  if (alias) {
    const page = await request(url.origin + url.pathname, options);
    if (!page.ok) {
      await page.body?.cancel();
      return null;
    }
    let canonical;
    await new HTMLRewriter().on('link[rel="canonical"]', {
      element(el) { canonical = el.getAttribute('href'); },
    }).transform(page).text();
    if (!isPostUrl(canonical)) return null;
    url = new URL(canonical);
  }
  const id = url.pathname.match(/activity[:-](\d{19})(?!\d)/)?.[1];
  return id ? 'https://www.linkedin.com/feed/update/urn:li:activity:' + id + '/' : null;
}

async function prepareCampaigns(posts, previous, request = fetch) {
  if (!Array.isArray(posts)) return 'invalid_posts';
  const saved = new Set(previous.map(p => p.url));
  const options = { redirect: 'manual', signal: AbortSignal.timeout(7000) };
  for (const post of posts) {
    if (typeof post?.url !== 'string') return 'invalid_post_url';
    if (saved.has(post.url)) continue;
    const url = URL.parse(post.url);
    if (!isPostUrl(post.url) && url?.hostname !== 'lnkd.in') return 'invalid_post_url';
    const resolved = await resolvePostUrl(post.url, options, request).catch(() => null);
    if (!resolved) return 'unresolved_post_url';
    post.url = resolved;
  }
  return postsError(posts);
}

function isResourceUrl(value) {
  try {
    const url = new URL(value);
    return typeof value === 'string' && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

import { compile, fill, norm, matcher } from './rules.js';
import { validFile } from './media.js';

function validAction(a, fallback) {
  if (!a || typeof a !== 'object') return false;
  const keys = [a.keyword ?? ''].flat();
  const validKey = k => typeof k === 'string' && k.length <= 200 && (norm(k) || (fallback && k === ''));
  const link = a.resourceUrl || '';
  const dm = a.dm;
  return keys.length <= 100 && (fallback || keys.length > 0) && keys.every(validKey) &&
    [undefined, 'exact', 'contains', 'word'].includes(a.match) &&
    (fallback && dm === undefined && !!link || typeof dm === 'string' && !!dm.trim() && dm.length <= 3000) &&
    (a.reply === undefined || typeof a.reply === 'string' && a.reply.length <= 1250) &&
    [undefined, '', 'like', 'celebrate', 'support', 'love', 'insightful', 'funny'].includes(a.reaction) &&
    (link ? isResourceUrl(link) : !(dm + (a.reply || '')).includes('{resourceUrl}')) &&
    (a.attachment == null || validFile(a.attachment));
}

function postsError(posts) {
  if (!Array.isArray(posts)) return 'invalid_posts';
  const seen = new Set();
  for (const p of posts) {
    if (typeof p?.url !== 'string' || !isPostUrl(p.url)) return 'invalid_post_url';
    const key = postKeyOf(p.url);
    if (seen.has(key)) return 'duplicate_post';
    seen.add(key);
    const valid = [undefined, 'draft', 'auto'].includes(p.mode) &&
      (p.active === undefined || typeof p.active === 'boolean') &&
      (p.title === undefined || (typeof p.title === 'string' && p.title.length <= 120)) &&
      validAction(p, true) && (p.rules === undefined || Array.isArray(p.rules) &&
        p.rules.length <= 30 && p.rules.every(rule => validAction(rule, false)));
    if (!valid) return 'invalid_posts';
  }
  return null;
}

function validPosts(posts) {
  return !postsError(posts);
}

function matchesKeyword(post, text) {
  return matcher(post)(norm(text)) !== undefined;
}

function directMessage(post, messages, firstName, newlyConnected) {
  const plan = compile({ ...post, keyword: [], rules: [] }, messages)({ name: firstName, text: '' }, newlyConnected);
  if (!plan.text.trim()) throw new Error('Empty DM');
  return plan.text;
}

export { postKeyOf, prepareCampaigns, validPosts, matchesKeyword, directMessage, fill, compile };
