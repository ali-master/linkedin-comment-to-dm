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
  const upload = (name, body) => fetch(base + '/api/media', {
    method: 'POST', headers: { 'x-bot-token': 'fixture', 'x-file-name': name }, body,
  });
  const image = await upload('photo.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL6mgAAAABJRU5ErkJggg==', 'base64'));
  assert.equal(image.status, 201);
  const photo = await image.json();
  assert.match(photo.id, /\.png$/);
  const video = await upload('clip.mp4', Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431', 'hex'));
  assert.equal(video.status, 201);
  const clip = await video.json();
  assert.match(clip.id, /\.mp4$/);
  assert.equal((await upload('fake.png', 'not an image')).status, 400);
  assert.equal((await fetch(base + '/api/activity')).status, 401);
  assert.equal((await fetch(base + '/api/comments?post=7473339094333464576')).status, 401);
  const browser = await chromium.launch({ executablePath: process.env.TEST_CHROME || undefined });
  t.after(() => browser.close());
  const ui = await browser.newPage();
  ui.setDefaultTimeout(5000);
  const errors = [];
  ui.on('pageerror', error => errors.push(error.message));
  await ui.goto(base);
  await ui.fill('#token', 'fixture');
  await ui.click('#login button');
  await ui.waitForSelector('#list .empty');
  const screenshot = async name => {
    if (process.env.SHOTS) await ui.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true });
  };
  await screenshot('home');
  await ui.click('.welcome button');
  await ui.setViewportSize({ width: 1440, height: 1000 });
  await ui.waitForSelector('#preview');
  await ui.evaluate(() => document.fonts.ready);
  await screenshot('studio');
  await ui.setViewportSize({ width: 375, height: 812 });
  await screenshot("studio-mobile");
  assert.ok(await ui.locator('#editor').evaluate(el => el.scrollWidth <= el.clientWidth));
  await ui.setViewportSize({ width: 1280, height: 800 });
  await ui.fill('#sample', 'ویدیو');
  assert.match(await ui.innerText('#preview'), /آموزش/);
  await ui.fill('#sample', 'ممنون');
  assert.match(await ui.innerText('#preview'), /کامنتت/);
  await ui.click('#editor .close');
  for (const [id, title, keyword] of [[1, 'راهنمای شبکه', 'لینک، Network'], [2, 'پروژه متن‌باز', 'Guide']]) {
    await ui.click('#add');
    await ui.fill('#name', title);
    await ui.fill('#url', 'https://www.linkedin.com/posts/test-' + id);
    assert.equal(await ui.isChecked('#draft'), true);
    await ui.selectOption('#match', 'word');
    await ui.fill('#keywords', keyword);
    await ui.fill('#sample', keyword.split('،')[0]);
    if (id === 1) {
      await ui.click('#addRule');
      await ui.fill('#terms', 'لینک');
      await ui.fill('#dm', 'سلام {firstName}\n' + title);
      await ui.fill('#reply', 'فرستادم {firstName}');
      await ui.click('#reactions [data-id="like"]');
      await ui.setInputFiles('#file', { name: 'demo.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 fixture') });
      await ui.waitForSelector('#clearFile');
      await ui.click('#branches button:last-child');
    }
    await ui.fill('#dm', 'سلام {firstName}\n' + title);
    assert.ok((await ui.innerText('#preview')).includes('سارا'));
    if (id === 2) await screenshot('form');
    await ui.click('#postForm #savePost');
    await ui.waitForSelector('#editor', { state: 'hidden' });
  }
  await ui.click('#list .row:first-child button.pill');
  await ui.waitForSelector('#list .off');
  assert.equal(loadConfig().posts[0].active, false);
  await ui.click('#list .off');
  await ui.waitForSelector('#list .off', { state: 'hidden' });
  await ui.click('#settings');
  await ui.check('#autoRun');
  await ui.selectOption('#poll', '60');
  await ui.selectOption('#gap', '30');
  await ui.click('#prefsForm button[type=submit]');
  await ui.waitForSelector('#preferences', { state: 'hidden' });
  assert.equal(loadConfig().autoRun, true);
  assert.equal(loadConfig().pollSeconds, 60);
  assert.equal(loadConfig().gapSeconds, 30);
  assert.ok(loadConfig().dryRun);
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.setContent('<main><section><a href="/" aria-label="Invite Sara to connect">Connect</a></section></main>');
  assert.equal(await getRelation(page), 'not_connected');
  const reaction = { slug: 'sara', id: 'target', text: 'Guide', output: { reaction: 'celebrate' } };
  await page.setContent(['other', 'target'].map(id =>
    '<article class="comments-comment-item" data-id="' + id + '"><a href="/in/sara/">Sara</a>' +
    '<p class="update-components-text">Guide</p><button aria-label="Like">Like</button>' +
    '<button aria-label="Celebrate" onclick="this.textContent=123">Celebrate</button></article>'
  ).join(''));
  await require('../actions').react(page, require('../bot').SEL, reaction);
  assert.deepEqual(await page.locator('[aria-label=Celebrate]').allInnerTexts(), ['Celebrate', '123']);
  await assert.rejects(require('../actions').react(page, require('../bot').SEL, { ...reaction, id: '' }), /comment_not_unique/);
  const messages = [];
  const publicActions = [];
  await context.exposeFunction('capture', text => messages.push(text));
  await context.exposeFunction('record', text => publicActions.push(text));
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    const html = url.pathname.startsWith('/posts/') ?
      (url.pathname.endsWith('1')
        ? '<article class="comments-comment-item"><a href="/in/sara/">Sara Test</a><p class="update-components-text">لينك</p>' +
        '<button aria-label="Like" onclick="record(1)">Like</button><button>Reply</button>' +
        '<div contenteditable="true"></div><button type="submit" onclick="record(this.previousElementSibling.innerText)">Submit</button></article>'
        : '<div componentkey="CommentComponentReference_urn:li:comment:(activity:123,456)">' +
          '<a href="/in/sara/"></a><a href="/in/sara/"><p><span><span aria-hidden="true">Sara Test • 1st</span></span></p></a>' +
          '<span data-testid="expandable-text-box">Guide</span></div>') :
      '<main><section><span class="dist-value">1st</span><button>Message</button></section></main>' +
      '<div class="msg-convo-wrapper"><h2>Sara Test</h2><div class="msg-s-message-list">History</div>' +
      '<input type="file" accept="application/pdf" onchange="document.querySelector(\'.msg-form__attachment\').hidden=false">' +
      '<div class="msg-form__attachment" hidden>File</div><div contenteditable="true" class="msg-form__contenteditable"></div>' +
      '<button class="msg-form__send-button" onclick="const x=this.previousElementSibling.innerText;capture(x);document.querySelector(\'.msg-s-message-list\').innerText=x">Send</button></div>';
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
  });
  const draft = await runOnce(context);
  assert.deepEqual(draft.posts.map(p => p.drafts), [1, 1]);
  assert.deepEqual(draft.events, []);
  assert.deepEqual(messages, []);
  assert.deepEqual(publicActions, []);
  await ui.click('#refresh');
  await ui.waitForFunction(() => document.getElementById('ready').textContent === '۲');
  await ui.click('#drafts');
  await ui.waitForSelector('#draftRows .msg');
  await screenshot('inbox');
  const job = require('../queue').list(loadConfig().posts[0]).items[0];
  await require('../bot').prepareDraft(context, job);
  const tab = context.pages().at(-1);
  assert.equal(await tab.locator('.msg-form__contenteditable').innerText(), job.output.text);
  assert.ok(await tab.locator('.msg-form__attachment').isVisible());
  await tab.close();
  assert.deepEqual(messages, []);
  for (const attachment of [photo, clip]) {
    const { SEL } = require('../bot');
    const view = await context.newPage();
    await view.goto('https://www.linkedin.com/in/sara/');
    await view.locator('input[type=file]').evaluate(el => { el.accept = '*/*'; });
    const recipient = { ...job, output: { ...job.output, attachment } };
    await require('../actions').compose(view, SEL, recipient, recipient.output.text);
    assert.ok(await view.locator('.msg-form__attachment').isVisible());
    assert.equal(await view.locator('input[type=file]').evaluate(el => el.files[0].name), attachment.id);
    await assert.rejects(require('../actions').compose(view, SEL, recipient), /existing_draft/);
    await view.close();
  }
  assert.deepEqual(messages, []);
  const cfg = loadConfig();
  for (const p of cfg.posts) p.mode = 'auto';
  writeJson(configPath, cfg);
  const dry = await runOnce(context, { overrides: { dryRun: false } });
  assert.deepEqual(dry.events.map(e => e.action), ['would_dm', 'would_dm']);
  assert.deepEqual(messages, []);
  assert.deepEqual(loadState().delivered, {});
  writeJson(configPath, { ...cfg, dryRun: false });
  const run = await runOnce(context, { overrides: { dryRun: false } });
  assert.deepEqual(run.events.map(e => e.action), ['dm_sent', 'reacted', 'comment_replied', 'dm_sent']);
  assert.deepEqual(publicActions, [1, 'فرستادم Sara']);
  assert.deepEqual(messages, ['سلام Sara\nراهنمای شبکه', 'سلام Sara\nپروژه متن‌باز']);
  assert.equal((await runOnce(context, { overrides: { dryRun: false } })).events.length, 0);
  assert.equal(messages.length, 2);
  await ui.click('#refresh');
  await ui.waitForFunction(() => document.getElementById('sent').textContent === '۲');
  await ui.click('#campaigns');
  await screenshot('list');
  await ui.click('#log');
  assert.equal(await ui.locator('#history .msg').count(), 2);
  assert.equal(await ui.innerText('#trendTotal'), '۲');
  await ui.selectOption('#range','7');
  await ui.waitForSelector('[data-slot=analytics-line-chart-svg]');
  await ui.selectOption('#filter', { index: 1 });
  assert.equal(await ui.innerText('#trendTotal'), '۱');
  assert.equal(await ui.locator('#history .msg').innerText(), messages[0]);
  await ui.setViewportSize({ width: 375, height: 812 });
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot('mobile');

  const { syncActivity, report } = require('../activity');
  const account = await browser.newContext({ serviceWorkers: 'block' });
  const postId = '7473339094333464576';
  const address = '/analytics/post-summary/urn:li:activity:' + postId + '/';
  await account.route('**/*', route => {
    const profile = route.request().url().includes('recent-activity');
    const card = '<article class="comments-comment-item" data-id="a"><a href="/in/sara/">Sara</a><p class="update-components-text">Hello</p></article>';
    const html = profile
      ? '<main><div role="listitem"><p>Repost</p></div><div role="listitem"><span data-testid="expandable-text-box">Demo project</span>' +
        '<button><svg id="comment-feed-compact"></svg>2</button><button><svg id="praise-consumption-feed-compact"></svg>18</button>' +
        '<button><svg id="repost-feed-compact"></svg>3</button><p>1,234 impressions</p><a href="' + address + '">Analytics</a></div></main>'
      : card + '<button onclick="this.nextElementSibling.firstChild.className=&quot;comments-comment-item&quot;;this.remove()">See previous replies</button>' +
        '<section><article class="waiting" data-id="b"><a href="/in/me/"><p>Me</p></a>' +
        '<p class="update-components-text">Thanks</p></article></section>';
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  const progress = { failed: 0, done: 0 };
  await syncActivity(account, 'me', false, progress);
  assert.equal(progress.done, 1);
  assert.equal(progress.failed, 0);
  assert.equal(report('me').posts[0].reactions, 18);
  assert.equal(report('me').posts[0].loaded, 2);
  assert.equal(report('me').posts[0].mine, 1);
  assert.equal(report('me').unique, 1);
  assert.equal(report('other').posts.length, 0);
  writeJson(configPath, { ...loadConfig(), mySlug: 'me', autoRun: false, dryRun: true });
  await ui.click('#refresh');
  await ui.waitForSelector('.postLabel');
  assert.equal(await ui.innerText('#views'), '۱٬۲۳۴');
  assert.equal(await ui.innerText('#interactions'), '۲۳');
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await ui.selectOption('#metric', 'loaded');
  assert.match(await ui.locator('#postChart button').getAttribute('aria-label'), /کامنت و پاسخ ۲/);
  await ui.click('.openComments');
  await ui.waitForSelector('.commentLine');
  assert.equal(await ui.locator('.commentLine').count(), 2);
  await ui.check('#excludeMe');
  assert.equal(await ui.locator('.commentLine').count(), 1);
  await ui.click('#usePost');
  assert.ok((await ui.inputValue('#url')).includes(postId));
  assert.ok(await ui.isChecked('#draft'));
  assert.equal(loadConfig().posts.length, 2);
  await ui.click('#editor .close');
  await ui.fill('#postSearch', 'no matching post');
  assert.equal(await ui.locator('.postLine').count(), 0);
  await ui.fill('#postSearch', '');
  await ui.click('#postChart button');
  await ui.waitForSelector('.commentLine');
  await ui.fill('#commentSearch', 'Sara');
  assert.equal(await ui.locator('.commentLine').count(), 1);
  await ui.click('#discussion .close');
  const scans = [];
  await ui.route('**/api/activity/sync', route => {
    scans.push(route.request().postDataJSON().older);
    return route.fulfill({ json: { running: true } });
  });
  await ui.route('**/api/activity', route => route.fulfill({
    json: { ...report('me'), posts: report('me').posts.map(p => ({ ...p, synced: 1 })), sync: {} },
  }));
  await ui.uncheck('#autoSync');
  await Promise.all([ui.waitForResponse('**/api/activity'), ui.click('#refresh')]);
  assert.deepEqual(scans, []);
  await Promise.all([ui.waitForResponse('**/api/activity/sync'), ui.check('#autoSync')]);
  await Promise.all([ui.waitForResponse('**/api/activity/sync'), ui.click('#older')]);
  assert.deepEqual(scans, [false, true]);
  assert.deepEqual(errors, []);
  await account.close();
});
