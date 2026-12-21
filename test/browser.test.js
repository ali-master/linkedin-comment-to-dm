'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');

test('offline dashboard and delivery across campaigns', { skip: !process.env.BROWSER_TEST, timeout: 100000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'campaign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.DATA_DIR = dir;
  const { configPath, writeJson, loadConfig, loadState } = require('../storage');
  const { runOnce, getRelation } = require('../bot');
  writeJson(configPath, { ...loadConfig(), activeHours: [0, 24] });
  const base = 'http://127.0.0.1:13789';
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, BOT_TOKEN: 'fixture', PORT: '13789', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => server.kill());
  await once(server.stdout, 'data');
  assert.equal((await fetch(base + '/api/dashboard')).status, 401);
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME || undefined });
  t.after(() => browser.close());
  const ui = await browser.newPage();
  ui.setDefaultTimeout(5000);
  ui.on('pageerror', error => console.error(error));
  await ui.goto(base);
  await ui.fill('#token', 'fixture');
  await ui.click('#login button');
  await ui.waitForSelector('#list .empty');
  const screenshot = async name => {
    if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
  };
  await screenshot('home');
  for (const [id, title, keyword] of [[1, 'راهنمای شبکه', 'لینک، Network'], [2, 'پروژه متن‌باز', 'Guide']]) {
    await ui.click('#add');
    await ui.fill('#name', title);
    await ui.fill('#url', 'https://www.linkedin.com/posts/test-' + id);
    await ui.fill('#keywords', keyword);
    await ui.fill('#dm', 'سلام {firstName}\n' + title);
    assert.ok((await ui.innerText('#preview')).includes('سارا'));
    if (id === 2) await screenshot('form');
    await ui.click('#postForm .primary');
    await ui.waitForSelector('#editor', { state: 'hidden' });
  }
  await ui.click('#list .row:first-child .pill');
  await ui.waitForSelector('#list .off');
  assert.equal(loadConfig().posts[0].active, false);
  await ui.click('#list .off');
  await ui.waitForSelector('#list .off', { state: 'hidden' });
  await ui.click('#settings');
  await ui.check('#autoRun');
  await ui.click('#prefsForm .primary');
  await ui.waitForSelector('#preferences', { state: 'hidden' });
  assert.equal(loadConfig().autoRun, true);
  assert.ok(loadConfig().dryRun);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.setContent('<main><section><a href="/" aria-label="Invite Sara to connect">Connect</a></section></main>');
  assert.equal(await getRelation(page), 'not_connected');
  const messages = [];
  await page.exposeFunction('capture', text => messages.push(text));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const html = url.pathname.startsWith('/posts/') ?
      (url.pathname.endsWith('1')
        ? '<article class="comments-comment-item"><a href="/in/sara/">Sara Test</a><p class="update-components-text">لينك</p></article>'
        : '<div componentkey="CommentComponentReference_urn:li:comment:(activity:123,456)">' +
          '<a href="/in/sara/"></a><a href="/in/sara/"><p><span><span aria-hidden="true">Sara Test • 1st</span></span></p></a>' +
          '<span data-testid="expandable-text-box">Guide</span></div>') :
      '<main><section><span class="dist-value">1st</span><button>Message</button></section></main>' +
      '<div class="msg-s-message-list">History</div><div contenteditable="true" class="msg-form__contenteditable"></div>' +
      '<button class="msg-form__send-button" onclick="capture(document.querySelector(\'[contenteditable]\').innerText)">Send</button>';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
  });
  const dry = await runOnce(context);
  assert.deepEqual(dry.events.map(e => e.action), ['would_dm', 'would_dm']);
  assert.deepEqual(messages, []);
  assert.deepEqual(loadState().delivered, {});
  const run = await runOnce(context, { overrides: { dryRun: false } });
  assert.deepEqual(run.events.map(e => e.action), ['dm_sent', 'dm_sent']);
  assert.deepEqual(messages, ['سلام Sara\nراهنمای شبکه', 'سلام Sara\nپروژه متن‌باز']);
  assert.equal((await runOnce(context, { overrides: { dryRun: false } })).events.length, 0);
  assert.equal(messages.length, 2);
  await ui.click('#refresh');
  await ui.waitForFunction(() => document.getElementById('sent').textContent === '۲');
  await screenshot('list');
  await ui.click('#log');
  assert.equal(await ui.locator('.msg').count(), 2);
  await ui.selectOption('#filter', { index: 1 });
  assert.equal(await ui.locator('.msg').innerText(), messages[0]);
  await ui.setViewportSize({ width: 375, height: 812 });
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot('mobile');
});
