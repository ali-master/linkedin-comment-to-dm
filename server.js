#!/usr/bin/env bun
import { launch } from './browser.js';
import * as queue from './queue.js';
import * as activity from './activity.js';
import { upload, maxBytes } from './media.js';
import { runOnce, prepareDraft, allowedOverrides } from './bot.js';
import { configPath, leadsPath, loadConfig, loadState, writeJson, revision } from './storage.js';
import { prepareCampaigns, validPosts, postKeyOf } from './campaigns.js';

const PORT = Number(Bun.env.PORT) || 3789;
const HOST = Bun.env.HOST || '127.0.0.1';
const TOKEN = Bun.env.BOT_TOKEN || '';
if (!TOKEN && !['127.0.0.1', 'localhost', '::1'].includes(HOST)) {
  throw new Error('Set BOT_TOKEN before listening on a network interface');
}

let context = null;
let busy = false;
let lastRun = null;

const log = (...a) => console.log(`[${new Date().toLocaleTimeString('fr-FR')}]`, ...a);

const responseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'self'; style-src-attr 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const send = (status, data) => Response.json(data, { status, headers: responseHeaders });

async function readBody(req) {
  if (Number(req.headers.get('content-length')) > 1e6) return null;
  try {
    let size = 0;
    const chunks = [];
    if (!req.body) return {};
    for await (const bytes of req.body) {
      size += bytes.byteLength;
      if (size > 1e6) return null;
      chunks.push(bytes);
    }
    return size ? JSON.parse(await new Blob(chunks).text()) : {};
  } catch {
    return null;
  }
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
  ['/font.woff2', ['node_modules/@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2', 'font/woff2']],
]);
for (const name of new Bun.Glob('dist/assets/*.{css,js}').scanSync(import.meta.dir)) {
  assets.set(name.slice(4), [name, name.endsWith('.css') ? 'text/css' : 'text/javascript']);
}

async function leads() {
  const csv = Bun.file(leadsPath);
  return await csv.exists() ? parseCsv(await csv.text()) : [];
}

let updating = false;
let stopping = false;
let timer;
let nextRun = null;
let sync = { running: false };
let reader;

async function syncProfile(owner, posts) {
  sync = { owner, running: true, total: posts.length, done: 0, failed: 0 };
  try {
    if (!context) reader = await launch({ headless: true });
    await activity.syncActivity(context || reader, owner, posts, sync);
  } catch (e) {
    sync.error = e.message === 'SESSION_EXPIRED' ? 'session_expired' : 'sync_failed';
  } finally {
    if (reader) await reader.close().catch(() => {});
    reader = null;
    sync.running = false;
    sync.finished = Date.now();
  }
}

function scheduledRun() {
  if (updating || sync.running) {
    timer = setTimeout(scheduledRun, 5000);
    return;
  }
  execute({}).catch(e => log('Scheduled run failed:', e.message));
}

function schedule(cfg) {
  clearTimeout(timer);
  nextRun = null;
  if (stopping || !cfg || busy || !cfg.autoRun || !cfg.posts.some(p => p.active !== false)) return;
  const [min, max] = cfg.watchIntervalMinutes || [12, 20];
  const delay = cfg.pollSeconds ? cfg.pollSeconds * 1000 : Math.max(1, Math.floor(min + Math.random() * (max - min + 1))) * 60000;
  nextRun = new Date(Date.now() + delay).toISOString();
  timer = setTimeout(scheduledRun, delay);
}

async function execute(overrides, draft = null, cfg) {
  busy = true;
  clearTimeout(timer);
  nextRun = null;
  try {
    cfg ??= await loadConfig();
    if (!context && (draft || (overrides.posts ?? cfg.posts).some(p => p.active !== false))) {
      context = await launch({ headless: Bun.env.HEADLESS === 'true' || cfg.headless === true });
      context.on('close', () => { context = null; });
    }
    if (draft) {
      await prepareDraft(context, draft);
      return;
    }
    const report = await runOnce(context, { overrides, config: cfg });
    lastRun = { at: new Date().toISOString(), ok: true, events: report.events.length,
      skipped: report.skipped, dryRun: report.dryRun };
    return report;
  } catch (e) {
    if (!draft) lastRun = { at: new Date().toISOString(), ok: false, error: e.message.split('\n')[0] };
    throw e;
  } finally {
    busy = false;
    schedule(cfg);
  }
}

async function dashboard() {
  const [cfg, state, rows] = await Promise.all([loadConfig(), loadState(), leads()]);
  const history = rows.reverse().map(row => ({
    ...row, message: row.statut === 'dm_envoye' ? state.messages[row.post + '|' + row.slug] : undefined,
  }));
  return { revision: revision(cfg), keys: cfg.posts.map(p => postKeyOf(p.url)), posts: cfg.posts, dryRun: cfg.dryRun,
    autoRun: !!cfg.autoRun, mySlug: cfg.mySlug, replyToComments: !!cfg.replyToComments,
    acceptIncomingInvites: !!cfg.acceptIncomingInvites, activeHours: cfg.activeHours || [0, 24],
    defaultDm: Array.isArray(cfg.messages.dm) ? cfg.messages.dm[0] : cfg.messages.dm,
    gapSeconds: cfg.gapSeconds || 0,
    pollSeconds: cfg.pollSeconds || 0,
    queued: cfg.posts.map(p => queue.count(p)),
    headless: Bun.env.HEADLESS === 'true' || cfg.headless === true,
    interval: cfg.watchIntervalMinutes || [12, 20], history, busy, lastRun, nextRun };
}

async function handle(req, server) {
  const { pathname: route, searchParams: params } = new URL(req.url);
  if (req.method === 'GET' && assets.has(route)) {
    const [file, type] = assets.get(route);
    return new Response(Bun.file(import.meta.dir + '/' + file), {
      headers: { ...responseHeaders, 'Content-Type': type },
    });
  }
  const host = req.headers.get('host');
  const origin = req.headers.get('origin');
  if (TOKEN && req.headers.get('x-bot-token') !== TOKEN) return send(401, { error: 'invalid_token' });
  if (!TOKEN && req.headers.get('sec-fetch-site') === 'cross-site') return send(403, { error: 'invalid_origin' });
  if (!TOKEN && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
    return send(403, { error: 'invalid_host' });
  }
  if (origin && !['http://', 'https://'].some(s => origin === s + host)) {
    return send(403, { error: 'invalid_origin' });
  }
  if (req.method === 'GET' && route === '/health') return send(200, { ok: true, busy, lastRun, nextRun });
  if (req.method === 'GET' && route === '/leads') {
    const rows = await leads();
    return send(200, { ok: true, count: rows.length, leads: rows });
  }
  if (req.method === 'GET' && route === '/api/dashboard') return send(200, await dashboard());
  if (route === '/api/activity' && req.method === 'GET') {
    const { mySlug, posts } = await loadConfig();
    return send(200, { ...activity.report(mySlug, posts), sync: sync.owner === mySlug ? sync : { running: false } });
  }
  if (route === '/api/comments' && req.method === 'GET') {
    const id = params.get('post');
    const offset = Number(params.get('offset'));
    if (!/^\d{19}$/.test(id) || !Number.isSafeInteger(offset) || offset < 0) return send(400, { error: 'invalid_query' });
    const { mySlug, posts } = await loadConfig();
    if (!activity.activeCampaigns(posts).some(p => postKeyOf(p.url) === id)) return send(404, { error: 'unapproved_campaign' });
    return send(200, activity.listComments(mySlug || '', id, offset));
  }
  if (req.method === 'POST' && route === '/api/media') {
    try { return send(201, await upload(req)); }
    catch (e) { return send(400, { error: e.message === 'invalid_size' ? 'invalid_size' : 'invalid_media' }); }
  }
  if (req.method === 'GET' && route === '/api/drafts') {
    const cfg = await loadConfig();
    const post = cfg.posts[Number(params.get('post'))];
    if (!post || post.active === false || post.mode === 'auto' || params.get('rev') !== revision(cfg)) return send(409, { error: 'stale_config' });
    return send(200, queue.list(post, Number(params.get('before')) || undefined));
  }

  const save = req.method === 'PUT' && route === '/api/dashboard';
  if (!save && !(req.method === 'POST' && ['/run', '/api/compose', '/api/activity/sync'].includes(route))) {
    return send(404, { error: 'not_found' });
  }
  const body = await readBody(req);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, { error: 'invalid_json' });
  // Protect the revision check and write across asynchronous file I/O.
  if (busy || updating) return send(409, { error: 'already_running' });
  updating = true;
  try {
    const cfg = await loadConfig();
    if (route === '/run' || route === '/api/compose') server.timeout(req, 0);
    return await change(route, body, cfg);
  } finally {
    updating = false;
  }
}

async function change(route, body, cfg) {
  if ((route !== '/run' || body.revision !== undefined) && body.revision !== revision(cfg)) {
    return send(409, { error: 'stale_config' });
  }
  if (route === '/api/activity/sync') {
    if (!cfg.mySlug) return send(400, { error: 'missing_slug' });
    // Old dashboard tabs still send an automatic discovery request with an "older" flag.
    if ('older' in body) return send(400, { error: 'discovery_disabled' });
    const posts = activity.activeCampaigns(cfg.posts);
    if (!posts.length) return send(200, { running: false, total: 0 });
    if (!sync.running) void syncProfile(cfg.mySlug, posts);
    return send(202, { running: true });
  }
  if (sync.running) return send(409, { error: 'already_running' });
  if (route === '/api/compose') {
    if (!Number.isSafeInteger(body.id)) return send(400, { error: 'invalid_query' });
    if (cfg.headless || Bun.env.HEADLESS === 'true') return send(409, { error: 'headless' });
    const draft = queue.draft(cfg, body.id);
    if (!draft) return send(404, { error: 'missing_draft' });
    try { await execute({}, draft, cfg); }
    catch (e) {
      const known = ['not_connected', 'existing_draft', 'already_received', 'profile_mismatch', 'attachment_failed', 'attachment_unavailable'];
      return send(409, { error: known.includes(e.message) ? e.message : 'compose_failed' });
    }
    return send(200, { ok: true });
  }
  if (route === '/api/dashboard') {
    const flags = ['autoRun', 'dryRun', 'replyToComments', 'acceptIncomingInvites'];
    if (!Array.isArray(body.posts) || flags.some(k => typeof body[k] !== 'boolean') ||
        typeof body.mySlug !== 'string' || /[/?#\s]/.test(body.mySlug) || (!body.dryRun && !body.mySlug)) {
      return send(400, { error: 'invalid_settings' });
    }
    if (body.gapSeconds !== undefined) {
      if (![0, 5, 15, 30, 60, 120].includes(body.gapSeconds)) return send(400, { error: 'invalid_settings' });
      cfg.gapSeconds = body.gapSeconds;
    }
    if (body.pollSeconds !== undefined) {
      if (!Number.isInteger(body.pollSeconds) || (body.pollSeconds !== 0 && (body.pollSeconds < 30 || body.pollSeconds > 86400))) {
        return send(400, { error: 'invalid_settings' });
      }
      cfg.pollSeconds = body.pollSeconds;
    }
    const error = await prepareCampaigns(body.posts, cfg.posts);
    if (error) return send(400, { error });
    for (const key of [...flags, 'posts', 'mySlug']) cfg[key] = body[key];
    await writeJson(configPath, cfg);
    queue.prune(cfg.posts);
    schedule(cfg);
    return send(200, await dashboard());
  }
  if (body.posts !== undefined && !validPosts(body.posts)) return send(400, { error: 'invalid_posts' });
  if (body.posts !== undefined && !allowedOverrides(cfg, body.posts)) return send(400, { error: 'unapproved_campaign' });
  if (body.posts?.some(p => p.mode === 'auto')) {
    const approved = cfg.posts.filter(p => p.mode === 'auto' && p.active !== false);
    if (body.posts.some(p => p.mode === 'auto' && !approved.some(a => revision(a) === revision(p)))) {
      return send(400, { error: 'unapproved_auto' });
    }
  }
  const report = await execute(body, null, cfg);
  return send(200, { ok: true, ...report });
}


const initial = await loadConfig();
const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  maxRequestBodySize: maxBytes,
  fetch: handle,
  error(error) {
    log(error.message);
    const expired = error.message === 'SESSION_EXPIRED';
    return send(expired ? 401 : 500, { ok: false, error: expired ? 'session_expired' : 'server_error' });
  },
});
log('Dashboard ' + server.url);
schedule(initial);

async function stop() {
  if (stopping) return;
  stopping = true;
  clearTimeout(timer);
  const closed = server.stop(true);
  if (reader) await reader.close().catch(() => {});
  if (context) await context.close().catch(() => {});
  await closed;
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
