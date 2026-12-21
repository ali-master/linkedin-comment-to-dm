'use strict';

const { DatabaseSync } = require('node:sqlite');
const { createHash } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const { root } = require('./storage');
const { postKeyOf, compile } = require('./campaigns');

let db;
function database() {
  if (db) return db;
  const file = path.join(root, 'campaigns.sqlite');
  db = new DatabaseSync(file);
  fs.chmodSync(file, 0o600);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;' +
    'CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, post TEXT, version TEXT, slug TEXT, data TEXT, UNIQUE(post, slug));' +
    'CREATE INDEX IF NOT EXISTS by_campaign ON jobs(post,version,id)');
  return db;
}

function version(post) {
  const { active, title, ...content } = post;
  return createHash('sha256').update(JSON.stringify(content)).digest('hex');
}

function ingest(post, comments, cfg, state, persist) {
  const key = postKeyOf(post.url);
  const hash = version(post);
  const plan = compile(post, cfg.messages);
  const found = new Map();
  for (const c of comments) {
    if (!c.slug || /[/?#\\\s|]/.test(c.slug) || c.slug === cfg.mySlug || found.has(c.slug)) continue;
    const job = key + '|' + c.slug;
    const output = plan(c, !!state.invited[job]);
    if (!output || !output.text.trim() || output.text.length > 8000 || output.reply.length > 1250) continue;
    found.set(c.slug, { ...c, output });
  }
  const eligible = [...found.values()].filter(c => !state.delivered[key + '|' + c.slug]);
  if (!persist) return { count: found.size, added: 0, pending: eligible };
  const sql = database();
  const insert = sql.prepare('INSERT OR IGNORE INTO jobs(post,version,slug,data) VALUES(?,?,?,?)');
  let added = 0;
  sql.exec('BEGIN IMMEDIATE');
  try {
    sql.prepare('DELETE FROM jobs WHERE post=? AND version<>?').run(key, hash);
    for (const c of eligible) added += insert.run(key, hash, c.slug, JSON.stringify(c)).changes;
    sql.exec('COMMIT');
  } catch (e) {
    sql.exec('ROLLBACK');
    throw e;
  }
  return { count: found.size, added, pending: null };
}

function pending(post, cfg, state) {
  const key = postKeyOf(post.url);
  const sql = database();
  const rows = sql.prepare('SELECT slug,data FROM jobs WHERE post=? AND version=? ORDER BY id');
  const batch = [], retry = [];
  const now = Date.now();
  const limit = cfg.maxProfileVisitsPerRun || 15;
  for (const row of rows.iterate(key, version(post))) {
    const job = key + '|' + row.slug;
    if (row.slug === cfg.mySlug || state.delivered[job]) continue;
    if (now - Date.parse(state.checked[job]) < (cfg.recheckPendingEveryMinutes || 60) * 60000) continue;
    if (now - Date.parse(state.invited[job]) > (cfg.stopRecheckingAfterDays || 21) * 86400000) continue;
    if (!state.invited[job]) batch.push(JSON.parse(row.data));
    else if (retry.length < limit) retry.push(JSON.parse(row.data));
    if (batch.length >= limit) break;
  }
  return batch.concat(retry).slice(0, limit);
}

function complete(post, slug) {
  database().prepare('DELETE FROM jobs WHERE post=? AND slug=?').run(post, slug);
}

function count(post) {
  return database().prepare('SELECT count(*) AS n FROM jobs WHERE post=? AND version=?').get(postKeyOf(post.url), version(post)).n;
}

function list(post, before = Number.MAX_SAFE_INTEGER) {
  const sql = database();
  const args = [postKeyOf(post.url), version(post)];

  const items = sql.prepare('SELECT id,data FROM jobs WHERE post=? AND version=? AND id<? ORDER BY id DESC LIMIT 50')
    .all(...args, before).map(row => ({ id: row.id, ...JSON.parse(row.data) }));
  return { count: count(post), items };
}

function draft(cfg, id) {
  const row = database().prepare('SELECT * FROM jobs WHERE id=?').get(id);
  if (!row || !cfg.posts.some(p => p.mode !== 'auto' && postKeyOf(p.url) === row.post && version(p) === row.version)) return null;
  return JSON.parse(row.data);
}

function prune(posts) {
  const versions = new Map(posts.map(p => [postKeyOf(p.url), version(p)]));
  const sql = database();
  for (const row of sql.prepare('SELECT DISTINCT post,version FROM jobs').all()) {
    if (versions.get(row.post) !== row.version) sql.prepare('DELETE FROM jobs WHERE post=?').run(row.post);
  }
}
module.exports = { database, count, ingest, pending, list, draft, complete, prune };
