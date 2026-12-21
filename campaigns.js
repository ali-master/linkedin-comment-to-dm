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

const { compile, fill, norm, matcher } = require('./public/rules');
const { validFile } = require('./media');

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

function validPosts(posts) {
  if (!Array.isArray(posts)) return false;
  const seen = new Set();
  return posts.every(p => {
    if (!p || typeof p.url !== 'string' || !isPostUrl(p.url)) return false;
    const key = postKeyOf(p.url);
    if (seen.has(key)) return false;
    seen.add(key);
    return [undefined, 'draft', 'auto'].includes(p.mode) &&
      (p.active === undefined || typeof p.active === 'boolean') &&
      (p.title === undefined || (typeof p.title === 'string' && p.title.length <= 120)) &&
      validAction(p, true) && (p.rules === undefined || Array.isArray(p.rules) &&
        p.rules.length <= 30 && p.rules.every(rule => validAction(rule, false)));
  });
}

function matchesKeyword(post, text) {
  return matcher(post)(norm(text)) !== undefined;
}

function directMessage(post, messages, firstName, newlyConnected) {
  const plan = compile({ ...post, keyword: [], rules: [] }, messages)({ name: firstName, text: '' }, newlyConnected);
  if (!plan.text.trim()) throw new Error('Empty DM');
  return plan.text;
}

module.exports = { postKeyOf, validPosts, matchesKeyword, directMessage, fill, compile };
