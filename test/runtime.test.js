import './fixture.js';
import { test, expect } from 'bun:test';
import { statePath, loadState, writeJson, root, windows } from '../storage.js';
import { upload, filePath } from '../media.js';

test('atomic saves preserve the delivery ledger and reject damaged data', async () => {
  const file = Bun.file(statePath);
  const original = await file.exists() ? await file.text() : null;
  try {
    await writeJson(statePath, { delivered: { first: 'saved' } });
    expect((await loadState()).delivered.first).toBe('saved');
    await writeJson(statePath, { delivered: { second: 'updated' } });
    expect((await loadState()).delivered).toEqual({ second: 'updated' });
    if (!windows) expect((await Bun.file(statePath).stat()).mode & 0o777).toBe(0o600);
    await Bun.write(statePath, '{invalid');
    await expect(loadState()).rejects.toThrow();
    await Bun.write(statePath, 'null');
    await expect(loadState()).rejects.toThrow();
  } finally {
    if (original === null) await Bun.file(statePath).delete();
    else await Bun.write(statePath, original);
  }
});

test('Web request uploads validate bytes and keep private files', async () => {
  const body = '%PDF-1.4 fixture';
  const request = size => new Request('http://localhost/api/media', {
    method: 'POST', body, headers: { 'Content-Length': String(size), 'X-File-Name': '../test.pdf' },
  });
  const result = await upload(request(body.length));
  expect(result.name).toBe('test.pdf');
  const stored = Bun.file(filePath(result));
  expect(await stored.text()).toBe(body);
  if (!windows) expect((await stored.stat()).mode & 0o777).toBe(0o600);
  await expect(upload(request(body.length + 1))).rejects.toThrow('invalid_size');
  expect([...new Bun.Glob('media/.private.tmp.*').scanSync({cwd:root, dot:true})]).toEqual([]);
});

test('two simultaneous dashboard edits cannot overwrite the same revision', async () => {
  const dir = root + '/server';
  const server = Bun.spawn([Bun.argv[0], 'server.js'], {
    env: { ...Bun.env, HOST:'127.0.0.1', PORT:'13790', BOT_TOKEN:'fixture', DATA_DIR:dir },
    stdout:'pipe', stderr:'inherit',
  });
  const endpoint = 'http://127.0.0.1:13790/api/dashboard';
  const headers = { 'x-bot-token':'fixture', 'Content-Type':'application/json' };
  try {
    expect((await server.stdout.getReader().read()).done).toBe(false);
    const cfg = await (await fetch(endpoint, {headers})).json();
    expect(cfg.dryRun).toBe(true);
    const campaign = { url: 'https://www.linkedin.com/posts/demo-activity-7390000000000000000', dm: 'Hi' };
    const failed = await fetch(endpoint, { method:'PUT', headers,
      body: JSON.stringify({ ...cfg, mySlug:'alice', autoRun:false, dryRun:true, posts:[campaign, campaign] }) });
    expect(failed.status).toBe(400);
    expect((await failed.json()).error).toBe('duplicate_post');
    const save = mySlug => fetch(endpoint, { method:'PUT', headers,
      body: JSON.stringify({ ...cfg, mySlug, autoRun:false, dryRun:true, posts:[] }) });
    const results = await Promise.all([save('alice'), save('bob')]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    const current = await (await fetch(endpoint, {headers})).json();
    expect(current.mySlug).toBe(results[0].ok?'alice':'bob');
    expect((await save('stale')).status).toBe(409);
    const call = (path, body) => fetch(new URL(path, endpoint), { method: 'POST', headers,
      body: JSON.stringify({ revision: current.revision, ...body }) });
    expect((await (await call('/run', {})).json()).skipped).toBe('no_active_posts');
    const deny = await call('/run', { posts: [campaign], dryRun: true });
    expect(deny.status).toBe(400);
    expect((await deny.json()).error).toBe('unapproved_campaign');
    expect(await (await call('/api/activity/sync', {})).json()).toEqual({ running: false, total: 0 });
    expect((await call('/api/activity/sync', { older: true })).status).toBe(400);
    expect((await fetch(endpoint, {headers:{...headers,origin:'https://example.org'}})).status).toBe(403);
    expect((await fetch(endpoint, {headers,method:'PUT',body:'{'})).status).toBe(400);
  } finally {
    server.kill();
    await server.exited;
  }
});
