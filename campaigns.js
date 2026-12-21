'use strict';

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

function isResourceUrl(value) {
  try {
    const url = new URL(value);
    return typeof value === 'string' && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validPosts(posts) {
  if (!Array.isArray(posts)) return false;
  const seen = new Set();
  return posts.every(p => {
    if (!p || typeof p.url !== 'string' || !isPostUrl(p.url)) return false;
    const key = postKeyOf(p.url);
    if (seen.has(key)) return false;
    seen.add(key);
    const keywords = Array.isArray(p.keyword) ? p.keyword : [p.keyword ?? ''];
    return keywords.every(k => typeof k === 'string' && k.length <= 200 && (k === '' || norm(k))) &&
      [undefined, 'exact', 'contains', 'word'].includes(p.match) &&
      (p.active === undefined || typeof p.active === 'boolean') &&
      (p.title === undefined || (typeof p.title === 'string' && p.title.length <= 120)) &&
      (p.dm === undefined || (typeof p.dm === 'string' && p.dm.trim() && p.dm.length <= 3000)) &&
      (p.resourceUrl === undefined || p.resourceUrl === '' || isResourceUrl(p.resourceUrl)) &&
      (p.resourceUrl || (p.dm && !p.dm.includes('{resourceUrl}')));
  });
}

function norm(text) {
  return (text || '').toLowerCase().normalize('NFD').replace(/\p{M}|\u0640/gu, '')
    .replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, ' ').trim();
}

function matchesKeyword(post, text) {
  const list = (Array.isArray(post.keyword) ? post.keyword : [post.keyword]).map(norm).filter(Boolean);
  if (!list.length) return true;
  const t = norm(text);
  if (post.match === 'exact') {
    const bare = t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    return list.includes(bare) || list.includes(t);
  }
  if (post.match === 'word') {
    return list.some(k => {
      const escaped = k.replace(/[.*+?^$|[\]{}()\\]/g, '\\$&');
      return new RegExp('(^|[^\\p{L}\\p{N}])' + escaped + '($|[^\\p{L}\\p{N}])', 'u').test(t);
    });
  }
  return list.some(k => t.includes(k));
}

function fill(template, vars) {
  return template.replace(/\{(\w+)\}/g, (_, k) => Object.hasOwn(vars, k) ? vars[k] : '');
}

function directMessage(post, messages, firstName, newlyConnected) {
  const template = post.dm || (newlyConnected && messages.dmNewConnection) || messages.dm;
  const chosen = Array.isArray(template) ? template[Math.floor(Math.random() * template.length)] : template;
  const text = fill(chosen, { firstName, resourceUrl: post.resourceUrl || '' });
  if (!text.trim()) throw new Error('Empty DM');
  return text;
}

module.exports = { postKeyOf, validPosts, matchesKeyword, directMessage, fill };
