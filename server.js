#!/usr/bin/env node
'use strict';
/**
 * Mini serveur local pour piloter le bot depuis n8n (ou n'importe quel outil qui sait faire un appel HTTP).
 * Aucune dépendance en plus : module http de Node.
 *
 *   npm run server
 *
 *   GET  /health  -> { ok, busy, lastRun }
 *   POST /run     -> lance un passage, renvoie le rapport (peut durer plusieurs minutes)
 *                    body JSON facultatif : { "dryRun": true, "posts": [ { url, keyword, resourceUrl } ] }
 *   GET  /leads   -> contenu de leads.csv en JSON
 *
 * Variables d'environnement :
 *   PORT       (défaut 3789)
 *   HOST       (défaut 127.0.0.1 ; mets 0.0.0.0 si n8n tourne dans Docker)
 *   BOT_TOKEN  (facultatif : si défini, chaque appel doit envoyer l'en-tête x-bot-token)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { launch } = require('./browser');
const queue = require('./queue');
const activity = require('./activity');
const { upload } = require('./media');
const { runOnce, prepareDraft } = require('./bot');
const { createHash } = require('node:crypto');
const { configPath, leadsPath: LEADS_PATH, loadConfig, loadState, writeJson } = require('./storage');
const { validPosts, postKeyOf } = require('./campaigns');

const PORT = Number(process.env.PORT) || 3789;
const HOST = process.env.HOST || '127.0.0.1';
const TOKEN = process.env.BOT_TOKEN || '';
if (!TOKEN && !['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  throw new Error('Set BOT_TOKEN before listening on a network interface');
}

let context = null;
let busy = false;
let lastRun = null;

const log = (...a) => console.log(`[${new Date().toLocaleTimeString('fr-FR')}]`, ...a);

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.setEncoding('utf8');
    req.on('error', () => resolve(null));
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve(null); } });
  });
}

function parseCsv(text) {
  const rows = [];
  for (const line of text.split('\n').filter(Boolean)) {
    const cells = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quoted && ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = !quoted;
      else if (ch === ',' && !quoted) { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur);
    rows.push(cells);
  }
  const [header, ...data] = rows;
  return header ? data.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? '']))) : [];
}

const assets = new Map([
  ['/', ['dist/index.html', 'text/html; charset=utf-8']],
  ['/rules.js', ['public/rules.js', 'text/javascript; charset=utf-8']],
  ['/font.woff2', ['node_modules/@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2', 'font/woff2']],
]);
const bundles = path.join(__dirname, 'dist/assets');
if (fs.existsSync(bundles)) {
  for (const name of fs.readdirSync(bundles)) {
    if (/\.(css|js)$/.test(name)) {
      assets.set('/assets/' + name, ['dist/assets/' + name, name.endsWith('.css') ? 'text/css' : 'text/javascript']);
    }
  }
}
const revision = cfg => createHash('sha256').update(JSON.stringify(cfg)).digest('hex');
const leads = () => fs.existsSync(LEADS_PATH) ? parseCsv(fs.readFileSync(LEADS_PATH, 'utf8')) : [];
let timer;
let nextRun = null;
let sync = { running: false };
let reader;

async function syncProfile(owner, older) {
  sync = { owner, running: true, older, total: 0, done: 0, failed: 0 };
  try {
    if (!context) reader = await launch({ headless: true });
    await activity.syncActivity(context || reader, owner, older, sync);
  } catch (e) {
    sync.error = ['session_expired', 'no_posts', 'wrong_profile'].includes(e.message) ? e.message : 'sync_failed';
  } finally {
    if (reader) await reader.close().catch(() => {});
    reader = null;
    sync.running = false;
    sync.finished = Date.now();
  }
}

function scheduledRun() {
  if (sync.running) {
    timer = setTimeout(scheduledRun, 5000);
    return;
  }
  execute({}).catch(e => log('Scheduled run failed:', e.message));
}

function schedule() {
  clearTimeout(timer);
  nextRun = null;
  const cfg = loadConfig();
  if (busy || !cfg.autoRun || !cfg.posts.some(p => p.active !== false)) return;
  const [min, max] = cfg.watchIntervalMinutes || [12, 20];
  const delay = cfg.pollSeconds ? cfg.pollSeconds * 1000 : Math.max(1, Math.floor(min + Math.random() * (max - min + 1))) * 60000;
  nextRun = new Date(Date.now() + delay).toISOString();
  timer = setTimeout(scheduledRun, delay);
}

async function execute(overrides, draft = null) {
  busy = true;
  clearTimeout(timer);
  nextRun = null;
  try {
    const cfg = loadConfig();
    if (!context) {
      context = await launch({ headless: process.env.HEADLESS === 'true' || cfg.headless === true });
      context.on('close', () => { context = null; });
    }
    if (draft) {
      await prepareDraft(context, draft);
      return;
    }
    const report = await runOnce(context, { overrides });
    lastRun = { at: new Date().toISOString(), ok: true, events: report.events.length,
      skipped: report.skipped, dryRun: report.dryRun };
    return report;
  } catch (e) {
    if (!draft) lastRun = { at: new Date().toISOString(), ok: false, error: e.message.split('\n')[0] };
    throw e;
  } finally {
    busy = false;
    schedule();
  }
}

function dashboard() {
  const cfg = loadConfig();
  const state = loadState();
  const history = leads().reverse().map(row => ({
    ...row, message: row.statut === 'dm_envoye' ? state.messages[row.post + '|' + row.slug] : undefined,
  }));
  return { revision: revision(cfg), keys: cfg.posts.map(p => postKeyOf(p.url)), posts: cfg.posts, dryRun: cfg.dryRun,
    autoRun: !!cfg.autoRun, mySlug: cfg.mySlug, replyToComments: !!cfg.replyToComments,
    acceptIncomingInvites: !!cfg.acceptIncomingInvites, activeHours: cfg.activeHours || [0, 24],
    defaultDm: Array.isArray(cfg.messages.dm) ? cfg.messages.dm[0] : cfg.messages.dm,
    gapSeconds: cfg.gapSeconds || 0,
    pollSeconds: cfg.pollSeconds || 0,
    queued: cfg.posts.map(p => queue.count(p)),
    headless: process.env.HEADLESS === 'true' || cfg.headless === true,
    interval: cfg.watchIntervalMinutes || [12, 20], history, busy, lastRun, nextRun };
}

async function handle(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  const route = req.url.split('?')[0];
  if (req.method === 'GET' && assets.has(route)) {
    const [file, type] = assets.get(route);
    res.setHeader('Content-Type', type);
    return res.end(fs.readFileSync(path.join(__dirname, file)));
  }
  if (TOKEN && req.headers['x-bot-token'] !== TOKEN) return send(res, 401, { error: 'invalid_token' });
  if (!TOKEN && req.headers['sec-fetch-site'] === 'cross-site') return send(res, 403, { error: 'invalid_origin' });
  if (!TOKEN && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host)) {
    return send(res, 403, { error: 'invalid_host' });
  }
  if (req.headers.origin && !['http://', 'https://'].some(s => req.headers.origin === s + req.headers.host)) {
    return send(res, 403, { error: 'invalid_origin' });
  }
  if (req.method === 'GET' && route === '/health') return send(res, 200, { ok: true, busy, lastRun, nextRun });
  if (req.method === 'GET' && route === '/leads') {
    const rows = leads();
    return send(res, 200, { ok: true, count: rows.length, leads: rows });
  }
  if (req.method === 'GET' && route === '/api/dashboard') return send(res, 200, dashboard());
  if (route === '/api/activity' && req.method === 'GET') {
    const { mySlug } = loadConfig();
    return send(res, 200, { ...activity.report(mySlug), sync: sync.owner === mySlug ? sync : { running: false } });
  }
  if (route === '/api/comments' && req.method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const id = params.get('post');
    const offset = Number(params.get('offset'));
    if (!/^\d{19}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0) return send(res, 400, { error: 'invalid_query' });
    return send(res, 200, activity.listComments(loadConfig().mySlug || '', id, offset));
  }
  if (route === '/api/activity/sync' && req.method === 'POST') {
    const body = await readBody(req);
    const cfg = loadConfig();
    if (body?.revision !== revision(cfg)) return send(res, 409, { error: 'stale_config' });
    if (!cfg.mySlug) return send(res, 400, { error: 'missing_slug' });
    if (busy) return send(res, 409, { error: 'already_running' });
    if (!sync.running) void syncProfile(cfg.mySlug, body.older === true);
    return send(res, 202, { running: true });
  }
  if (req.method === 'POST' && route === '/api/media') {
    try { return send(res, 201, await upload(req)); }
    catch (e) { return send(res, 400, { error: e.message === 'invalid_size' ? 'invalid_size' : 'invalid_media' }); }
  }
  if (req.method === 'GET' && route === '/api/drafts') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const cfg = loadConfig();
    const post = cfg.posts[Number(params.get('post'))];
    if (!post || post.mode === 'auto' || params.get('rev') !== revision(cfg)) return send(res, 409, { error: 'stale_config' });
    return send(res, 200, queue.list(post, Number(params.get('before')) || undefined));
  }
  if (req.method === 'POST' && route === '/api/compose') {
    const body = await readBody(req);
    if (busy || sync.running) return send(res, 409, { error: 'already_running' });
    const cfg = loadConfig();
    if (body?.revision !== revision(cfg) || !Number.isSafeInteger(body.id)) return send(res, 409, { error: 'stale_config' });
    if (cfg.headless || process.env.HEADLESS === 'true') return send(res, 409, { error: 'headless' });
    const draft = queue.draft(cfg, body.id);
    if (!draft) return send(res, 404, { error: 'missing_draft' });
    try { await execute({}, draft); }
    catch (e) {
      const known = ['not_connected', 'existing_draft', 'already_received', 'profile_mismatch', 'attachment_failed', 'attachment_unavailable'];
      return send(res, 409, { error: known.includes(e.message) ? e.message : 'compose_failed' });
    }
    return send(res, 200, { ok: true });
  }
  const save = req.method === 'PUT' && route === '/api/dashboard';
  if (!save && !(req.method === 'POST' && route === '/run')) return send(res, 404, { error: 'not_found' });
  const body = await readBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, { error: 'invalid_json' });
  if (busy) return send(res, 409, { error: 'already_running' });
  if (body.posts !== undefined && !validPosts(body.posts)) return send(res, 400, { error: 'invalid_posts' });
  if (save) {
    const cfg = loadConfig();
    if (revision(cfg) !== body.revision) return send(res, 409, { error: 'stale_config' });
    const flags = ['autoRun', 'dryRun', 'replyToComments', 'acceptIncomingInvites'];
    if (!Array.isArray(body.posts) || flags.some(k => typeof body[k] !== 'boolean') ||
        typeof body.mySlug !== 'string' || /[/?#\s]/.test(body.mySlug) || (!body.dryRun && !body.mySlug)) {
      return send(res, 400, { error: 'invalid_settings' });
    }
    if (body.gapSeconds !== undefined) {
      if (![0, 5, 15, 30, 60, 120].includes(body.gapSeconds)) return send(res, 400, { error: 'invalid_settings' });
      cfg.gapSeconds = body.gapSeconds;
    }
    if (body.pollSeconds !== undefined) {
      if (!Number.isInteger(body.pollSeconds) || (body.pollSeconds !== 0 && (body.pollSeconds < 30 || body.pollSeconds > 86400))) {
        return send(res, 400, { error: 'invalid_settings' });
      }
      cfg.pollSeconds = body.pollSeconds;
    }
    for (const key of [...flags, 'posts', 'mySlug']) cfg[key] = body[key];
    writeJson(configPath, cfg);
    queue.prune(cfg.posts);
    schedule();
    return send(res, 200, dashboard());
  }
  if (sync.running) return send(res, 409, { error: 'already_running' });
  if (body.revision && body.revision !== revision(loadConfig())) return send(res, 409, { error: 'stale_config' });
  if (body.posts?.some(p => p.mode === 'auto')) {
    const approved = loadConfig().posts.filter(p => p.mode === 'auto' && p.active !== false);
    if (body.posts.some(p => p.mode === 'auto' && !approved.some(a => revision(a) === revision(p)))) {
      return send(res, 400, { error: 'unapproved_auto' });
    }
  }
  const report = await execute(body);
  return send(res, 200, { ok: true, ...report });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => {
    log(e.message);
    const expired = e.message === 'SESSION_EXPIRED';
    send(res, expired ? 401 : 500, { ok: false, error: expired ? 'session_expired' : 'server_error' });
  });
});
server.listen(PORT, HOST, () => {
  log('Dashboard http://' + HOST + ':' + PORT);
  schedule();
});
async function stop() {
  clearTimeout(timer);
  server.close();
  if (reader) await reader.close().catch(() => {});
  if (context) await context.close().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
