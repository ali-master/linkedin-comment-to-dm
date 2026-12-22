import './fixture.js';
import { test, expect } from 'bun:test';
import { chromium } from 'playwright';
import { configPath, writeJson, loadConfig, loadState } from '../storage.js';
import { loadAllComments, extractComments, runOnce, getRelation, prepareDraft, SEL } from '../bot.js';
import * as actions from '../actions.js';
import * as queue from '../queue.js';
import { syncActivity, report } from '../activity.js';

test.skipIf(!Bun.env.BROWSER_TEST)('offline dashboard and delivery across campaigns', async () => {
  await writeJson(configPath, { ...(await loadConfig()), activeHours: [0, 24] });
  const base = 'http://127.0.0.1:13789';
  const server = Bun.spawn([Bun.argv[0], 'server.js'], {
    env: { ...Bun.env, BOT_TOKEN: 'fixture', PORT: '13789', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser;
  try {
    const started = await server.stdout.getReader().read();
    expect(started.done).toBe(false);
    expect((await fetch(base + '/api/dashboard')).status).toBe(401);
    const upload = (name, body) => fetch(base + '/api/media', {
      method: 'POST', headers: { 'x-bot-token': 'fixture', 'x-file-name': name }, body,
    });
    const image = await upload('photo.png', Uint8Array.fromBase64('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL6mgAAAABJRU5ErkJggg=='));
    expect(image.status).toBe(201);
    const photo = await image.json();
    expect(photo.id).toMatch(/\.png$/);
    const video = await upload('clip.mp4', Uint8Array.fromHex('000000206674797069736f6d0000020069736f6d69736f32617663316d703431'));
    expect(video.status).toBe(201);
    const clip = await video.json();
    expect(clip.id).toMatch(/\.mp4$/);
    expect((await upload('fake.png', 'not an image')).status).toBe(400);
    expect((await fetch(base + '/api/activity')).status).toBe(401);
    expect((await fetch(base + '/api/comments?post=7473339094333464576')).status).toBe(401);
    browser = await chromium.launch({ executablePath: Bun.env.TEST_CHROME || undefined });
    const ui = await browser.newPage();
    const selectOption = async (id, value) => {
      const field = ui.locator('#' + id);
      await field.click();
      const items = ui.locator('[data-slot=halo-select-item]:visible');
      const option = typeof value === 'number' ? items.nth(value) :
        ui.locator('[data-slot=halo-select-item][data-value="' + value + '"]:visible');
      await option.click();
      await field.waitFor({ state: 'visible' });
    };
    ui.setDefaultTimeout(5000);
    const errors = [];
    ui.on('pageerror', error => errors.push(error.message));
    await ui.goto(base);
    await ui.fill('#token', 'fixture');
    await ui.click('#login button');
    await ui.waitForSelector('#list .empty');
    const screenshot = async name => {
      if (Bun.env.SHOTS) await ui.screenshot({ path: Bun.env.SHOTS + '/' + name + '.png', fullPage: true });
    };
    await screenshot('home');
    expect(await ui.locator('select').count()).toBe(0);
    await ui.click('#theme');
    expect(await ui.locator('html').getAttribute('class')).toContain('dark');
    await ui.click('.welcome button');
    await ui.setViewportSize({ width: 1440, height: 1000 });
    await ui.waitForSelector('#preview');
    await ui.evaluate(() => document.fonts.ready);
    await screenshot('studio');
    await ui.setViewportSize({ width: 375, height: 812 });
    await screenshot("studio-mobile");
    expect(await ui.locator('#editor').evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await ui.setViewportSize({ width: 1280, height: 800 });
    await ui.fill('#sample', 'ویدیو');
    expect(await ui.innerText('#preview')).toMatch(/آموزش/);
    await ui.fill('#sample', 'ممنون');
    expect(await ui.innerText('#preview')).toMatch(/کامنتت/);
    await ui.click('#editor .close');
    for (const [id, title, keyword] of [[1, 'راهنمای شبکه', 'لینک، Network'], [2, 'پروژه متن‌باز', 'Guide']]) {
      await ui.click('#add');
      await ui.fill('#name', title);
      await ui.fill('#url', 'https://www.linkedin.com/posts/test-' + id);
      expect(await ui.locator('#draft').getAttribute('aria-pressed')).toBe('true');
      await selectOption('match', 'word');
      await ui.fill('#keywords', keyword);
      await ui.fill('#sample', keyword.split('،')[0]);
      if (id === 1) {
        await ui.click('#addRule');
        await ui.fill('#terms', 'لینک');
        await ui.fill('#dm', 'سلام {firstName}\n' + title);
        await ui.fill('#reply', 'فرستادم {firstName}');
        await ui.click('#reactions [data-id="like"]');
        const pdf = Bun.env.DATA_DIR + '/demo.pdf';
        await Bun.write(pdf, '%PDF-1.4 fixture');
        await ui.setInputFiles('#file', pdf);
        await ui.waitForSelector('#clearFile');
        await ui.click('#branches button:last-child');
      }
      await ui.fill('#dm', 'سلام {firstName}\n' + title);
      expect((await ui.innerText('#preview')).includes('سارا')).toBeTruthy();
      if (id === 2) await screenshot('form');
      await ui.click('#postForm #savePost');
      await ui.waitForSelector('#editor', { state: 'hidden' });
    }
    await ui.click('#list .row:first-child button.pill');
    await ui.waitForSelector('#list .off');
    expect((await loadConfig()).posts[0].active).toBe(false);
    await ui.click('#list .off');
    await ui.waitForSelector('#list .off', { state: 'hidden' });
    await ui.click('#settings');
    await ui.click('[data-control=autoRun]');
    await selectOption('poll', '60');
    await selectOption('gap', '30');
    await ui.click('#prefsForm button[type=submit]');
    await ui.waitForSelector('#preferences', { state: 'hidden' });
    expect((await loadConfig()).autoRun).toBe(true);
    expect((await loadConfig()).pollSeconds).toBe(60);
    expect((await loadConfig()).gapSeconds).toBe(30);
    expect((await loadConfig()).dryRun).toBeTruthy();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.setContent('<main><section><a href="/" aria-label="Invite Sara to connect">Connect</a></section></main>');
    expect(await getRelation(page)).toBe('not_connected');
    const reaction = { slug: 'sara', id: 'target', text: 'Guide', output: { reaction: 'celebrate' } };
    await page.setContent('<base href="https://www.linkedin.com/">' + ['other', 'target'].map(id =>
      '<article class="comments-comment-item" data-id="' + id + '"><a href="/in/sara/">Sara</a>' +
      '<p class="update-components-text">Guide</p><button aria-label="Like">Like</button>' +
      '<button aria-label="Celebrate" onclick="this.textContent=123">Celebrate</button></article>'
    ).join(''));
    await actions.react(page, SEL, reaction);
    expect(await page.locator('[aria-label=Celebrate]').allInnerTexts()).toEqual(['Celebrate', '123']);
    await expect(actions.react(page, SEL, { ...reaction, id: '' })).rejects.toThrow(/comment_not_unique/);
    const flatComment = { ...reaction, name: 'Sara Test', output: { reaction: 'like' } };
    const composer = (prefix) => `
      <base href="https://www.linkedin.com/"><main componentkey="pagedCommentsContainer">
        <div contenteditable="true" id="unrelated">Existing post draft</div>
        <article class="comments-comment-item" data-id="target">
          <a href="/in/sara/">Sara Test</a><p class="update-components-text">Guide</p>
          <div role="button" onclick="this.firstChild.id = this.firstChild.id.startsWith('like') ? 'thumbs-up-outline-feed-compact' : 'like-consumption-feed-compact'"><svg id="thumbs-up-outline-feed-compact"></svg></div>
          <button aria-label="Reply" onclick="document.getElementById('answer').focus()">Reply</button>
        </article>
        <div></div>
        <div>
          <div id="answer" contenteditable="true"><span data-type="mention" contenteditable="false">${prefix}</span>&nbsp;</div>
          <button onclick="const row=document.getElementById('saved');row.firstElementChild.nextElementSibling.innerText=document.getElementById('answer').innerText;row.className='comments-comment-item';this.innerText='Posted'">Reply</button>
        </div>
        <article id="saved" data-id="answer-id" data-parent-id="target">
          <a href="/in/me/">Me</a><p class="update-components-text"></p>
        </article>
      </main>`;
    await page.setContent(composer('Different Name'));
    await expect(actions.reply(page, SEL, flatComment, 'Sent', 'me')).rejects.toThrow('reply_recipient_or_draft_mismatch');
    await page.setContent(composer(flatComment.name));
    for (let attempt = 0; attempt < 2; attempt++) {
      await actions.react(page, SEL, flatComment);
      await actions.reply(page, SEL, flatComment, 'Sent', 'me');
    }
    expect(await page.locator('svg[id="like-consumption-feed-compact"]').count()).toBe(1);
    expect((await page.innerText('#saved p')).replace(/\s+/g,' ')).toBe('Sara Test Sent');
    expect(await page.innerText('#unrelated')).toBe('Existing post draft');

    await page.setContent('<div style="height:3000px"></div><article class="comments-comment-item">First</article>' +
      '<script>addEventListener("scroll",()=>document.body.insertAdjacentHTML("beforeend", ' +
      '`<article class="comments-comment-item">Second</article>`),{once:true})</script>');
    await loadAllComments(page);
    expect(await page.locator(SEL.comment).count()).toBe(2);

    const full = await context.newPage();
    const profile = 'https://www.linkedin.com/in/sara/';
    const dm = { name: 'Sara Test', slug: 'sara', output: { text: 'Here is the requested link' } };
    let names = ['Another person'];
    await full.route('**/*', route => route.fulfill({ contentType: 'text/html', body:
      route.request().url() === profile
        ? '<main><section><a href="/messaging/compose/?recipient=sample">Message</a></section></main>'
        : '<div class="msg-compose-container"><div class="msg-connections-typeahead__added-recipients">' +
          names.map(name => `<span class="artdeco-pill__text">${name}</span>`).join('') +
          '</div><div class="msg-s-message-list">History</div><form class="msg-form">' +
          '<div> Press Enter to Send </div><div class="msg-form__contenteditable" contenteditable="true"></div>' +
          '</form></div><script>document.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();' +
          'document.querySelector(".msg-s-message-list").innerText=e.target.innerText}}</script>',
    }));
    for (const labels of [['Another person'], [dm.name, 'Someone else']]) {
      names = labels;
      await full.goto(profile);
      await expect(actions.sendDM(full, SEL, dm, dm.output.text)).rejects.toThrow('recipient_mismatch');
      expect(await full.locator(SEL.msgBox).innerText()).toBe('');
    }
    names = [dm.name];
    await full.goto(profile);
    expect(await actions.sendDM(full, SEL, dm, dm.output.text)).toBe('sent');
    await full.close();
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
          : '<div componentkey="CommentComponentReference_urn:li:comment:(activity:' + url.pathname.split('-').pop() + ',456)">' +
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
    expect(draft.posts.map(p => p.drafts)).toEqual([1, 1]);
    expect(draft.events).toEqual([]);
    expect(messages).toEqual([]);
    expect(publicActions).toEqual([]);
    await ui.click('#refresh');
    await ui.waitForFunction(() => document.getElementById('ready').textContent === '۲');
    await ui.click('#drafts');
    await ui.waitForSelector('#draftRows .msg');
    await screenshot('inbox');
    const job = queue.list((await loadConfig()).posts[0]).items[0];
    await prepareDraft(context, job);
    const tab = context.pages().at(-1);
    expect(await tab.locator('.msg-form__contenteditable').innerText()).toBe(job.output.text);
    expect(await tab.locator('.msg-form__attachment').isVisible()).toBeTruthy();
    await tab.close();
    expect(messages).toEqual([]);
    for (const attachment of [photo, clip]) {
      const view = await context.newPage();
      await view.goto('https://www.linkedin.com/in/sara/');
      await view.locator('input[type=file]').evaluate(el => { el.accept = '*/*'; });
      const recipient = { ...job, output: { ...job.output, attachment } };
      await actions.compose(view, SEL, recipient, recipient.output.text);
      expect(await view.locator('.msg-form__attachment').isVisible()).toBeTruthy();
      expect(await view.locator('input[type=file]').evaluate(el => el.files[0].name)).toBe(attachment.id);
      await expect(actions.compose(view, SEL, recipient)).rejects.toThrow(/existing_draft/);
      await view.close();
    }
    expect(messages).toEqual([]);
    const cfg = (await loadConfig());
    for (const p of cfg.posts) p.mode = 'auto';
    await writeJson(configPath, cfg);
    const dry = await runOnce(context, { overrides: { dryRun: false } });
    expect(dry.events.map(e => e.action)).toEqual(['would_dm', 'would_dm']);
    expect(messages).toEqual([]);
    expect((await loadState()).delivered).toEqual({});
    await writeJson(configPath, { ...cfg, dryRun: false });
    const run = await runOnce(context, { overrides: { dryRun: false } });
    expect(run.events.map(e => e.action)).toEqual(['dm_sent', 'reacted', 'comment_replied', 'dm_sent']);
    expect(publicActions).toEqual([1, 'فرستادم Sara']);
    expect(messages).toEqual(['سلام Sara\nراهنمای شبکه', 'سلام Sara\nپروژه متن‌باز']);
    expect((await runOnce(context, { overrides: { dryRun: false } })).events.length).toBe(0);
    expect(messages.length).toBe(2);
    await ui.click('#refresh');
    await ui.waitForFunction(() => document.getElementById('sent').textContent === '۲');
    await ui.click('#campaigns');
    await screenshot('list');
    await ui.click('#log');
    expect(await ui.locator('#history .msg').count()).toBe(2);
    expect(await ui.innerText('#trendTotal')).toBe('۲');
    await selectOption('range','7');
    await ui.waitForSelector('[data-slot=analytics-line-chart-svg]');
    await selectOption('filter', 1);
    expect(await ui.innerText('#trendTotal')).toBe('۱');
    expect(await ui.locator('#history .msg').innerText()).toBe(messages[0]);
    await ui.setViewportSize({ width: 375, height: 812 });
    expect(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await screenshot('mobile');

    const account = await browser.newContext({ serviceWorkers: 'block' });
    const flat = await account.newPage();
    const prefix = 'CommentComponentReference_urn:li:comment:';
    for (const dir of ['ltr', 'rtl']) {
      const rows = [12, 52, 92, 52, 12].map((padding, i) =>
        `<div componentkey="${prefix}${i}" style="padding-inline-start:${padding}px"><a href="/in/test/">Name</a></div>`);
      await flat.setContent(`<main dir="${dir}" componentkey="pagedCommentsContainer">${rows.join('')}</main>`);
      expect((await extractComments(flat, true)).map(c => c.parentId)).toEqual([
        null, prefix + '0', prefix + '1', prefix + '0', null,
      ]);
    }
    await flat.setContent('<article class="comments-comment-item"><p class="update-components-text">' +
      '<a href="https://www.linkedin.com/in/mentioned/">Mentioned</a> thanks</p></article>');
    expect((await extractComments(flat))[0].slug).toBeNull();
    await flat.close();
    const postId = '7473339094333464576';
    const campaign = { url: 'https://www.linkedin.com/feed/update/urn:li:activity:' + postId + '/', mode: 'draft', dm: 'Test' };
    const paused = { ...campaign, url: campaign.url.replace(postId, '7473339094333464577'), active: false };
    const campaigns = [campaign, paused];
    const visits = [];
    const address = '/analytics/post-summary/urn:li:activity:' + postId + '/';
    await account.route('**/*', route => {
      visits.push(route.request().url());
      const card = '<article class="comments-comment-item" data-id="a"><a href="/in/sara/">Sara</a>' +
        '<p class="update-components-text">👋 Ali <a href="/in/ali/"><strong>Ali</strong></a><br>ممنونم بابت جزئیات' +
        '<button aria-hidden="true" data-testid="expandable-text-button" onclick="setTimeout(() => this.replaceWith(&quot; ادامه‌ی نظر https://example.com/doc، ممنون&quot;), 80)">… more</button>' +
        '</p><button onclick="this.parentElement.remove()">More</button></article>';
      const html = '<main><div role="listitem"><p>Repost</p></div><div role="listitem"><span data-testid="expandable-text-box">Demo project ' +
          '<a href="https://www.linkedin.com/safety/go/?url=https%3A%2F%2Fexample.org%2Fdetail%3Fa%3D1%26b%3D2">Resource</a>' +
          '<button onclick="this.replaceWith(&quot; full description&quot;)">… voir plus</button></span>' +
          '<button><svg id="comment-feed-compact"></svg>2</button><button><svg id="praise-consumption-feed-compact"></svg>18</button>' +
          '<button><svg id="repost-feed-compact"></svg>3</button><p>1,234 impressions</p><a href="' + address + '">Analytics</a></div></main>'
        + '<article class="comments-comment-item" data-id="urn:li:comment:(activity:7473339094333464577,2)">' +
          '<a href="/in/other/">Other</a><p class="update-components-text">Other post</p></article>'
        + card + '<button onclick="this.nextElementSibling.firstChild.className=&quot;comments-comment-item&quot;;this.remove()">See previous replies</button>' +
          '<section><article class="waiting" data-id="b" data-parent-id="a"><a href="/in/me/"></a><a href="/in/me/"><p>Me</p></a>' +
          '<p class="update-components-text">Thanks</p></article></section>';
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: html });
    });
    const progress = { failed: 0, done: 0 };
    await syncActivity(account, 'me', [paused], progress);
    expect(visits).toEqual([]);
    await syncActivity(account, 'me', campaigns, progress);
    expect(visits).toEqual([campaign.url]);
    expect(progress.total).toBe(1);
    expect(progress.done).toBe(1);
    expect(progress.failed).toBe(0);
    expect(report('me', campaigns).posts[0].reactions).toBe(18);
    expect(report('me', campaigns).posts[0].loaded).toBe(2);
    expect(report('me', campaigns).posts[0].mine).toBe(1);
    expect(report('me', campaigns).unique).toBe(1);
    expect(report('other', campaigns).posts.length).toBe(0);
    const updated = { ...(await loadConfig()), posts: campaigns, mySlug: 'me', autoRun: false, dryRun: true };
    await writeJson(configPath, updated);
    await expect(runOnce(account, { config: updated, overrides: { posts: [{ ...paused, active: true }] } })).rejects.toThrow('unapproved_campaign');
    expect(visits).toEqual([campaign.url]);
    const result = await runOnce(account, { config: updated });
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0].comments).toBe(1);
    expect(visits).toEqual([campaign.url, campaign.url]);
    const forbidden = await fetch(base + '/api/comments?post=7473339094333464577&offset=0', {headers:{'x-bot-token':'fixture'}});
    expect(forbidden.status).toBe(404);
    await ui.click('#refresh');
    await ui.waitForSelector('.postLabel');
    expect(await ui.innerText('#views')).toBe('۱٬۲۳۴');
    expect(await ui.innerText('#interactions')).toBe('۲۳');
    expect(await ui.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
    await selectOption('metric', 'loaded');
    expect(await ui.locator('#postChart button').getAttribute('aria-label')).toMatch(/کامنت و پاسخ ۲/);
    await ui.click('.openComments');
    await ui.waitForSelector('.commentLine');
    expect(await ui.locator('.commentLine').count()).toBe(2);
    expect(await ui.locator('.replies .commentLine').count()).toBe(1);
    expect(await ui.locator('.replies .commentLine b').innerText()).toBe('Me');
    expect(await ui.locator('.postContent').innerText()).toBe('Demo project Resource full description');
    expect(await ui.locator('.postContent a').getAttribute('href')).toBe('https://example.org/detail?a=1&b=2');
    expect(await ui.locator('.postLine a').getAttribute('href')).toBe('https://example.org/detail?a=1&b=2');
    const body = ui.locator('.commentLine p').first();
    expect(await body.innerText()).toBe('👋 Ali Ali\nممنونم بابت جزئیات ادامه‌ی نظر https://example.com/doc، ممنون');
    expect(await body.locator('a').allTextContents()).toEqual(['Ali', 'https://example.com/doc']);
    expect(await body.locator('a').first().getAttribute('href')).toBe('https://www.linkedin.com/in/ali/');
    expect(await body.locator('a').last().getAttribute('target')).toBe('_blank');
    expect(await ui.locator('#discussion').evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await ui.click('.threadToggle');
    expect(await ui.locator('.commentLine').count()).toBe(1);
    await ui.click('.threadToggle');
    await ui.fill('#commentSearch', 'Thanks');
    expect(await ui.locator('.contextOnly').count()).toBe(1);
    await ui.fill('#commentSearch', '');
    await ui.click('[data-control=excludeMe]');
    expect(await ui.locator('.commentLine').count()).toBe(1);
    await ui.click('#usePost');
    expect((await ui.inputValue('#url')).includes(postId)).toBeTruthy();
    expect(await ui.locator('#draft').getAttribute('aria-pressed')).toBe('true');
    expect((await loadConfig()).posts.length).toBe(2);
    await ui.click('#editor .close');
    await ui.fill('#postSearch', 'no matching post');
    expect(await ui.locator('.postLine').count()).toBe(0);
    await ui.fill('#postSearch', '');
    await ui.click('#postChart button');
    await ui.waitForSelector('.commentLine');
    await ui.fill('#commentSearch', 'Sara');
    expect(await ui.locator('.commentLine').count()).toBe(1);
    await ui.click('#discussion .close');
    const scans = [];
    await ui.route('**/api/activity/sync', route => {
      scans.push(route.request().postDataJSON());
      return route.fulfill({ json: { running: true } });
    });
    await ui.route('**/api/activity', route => route.fulfill({
      json: { ...report('me', campaigns), posts: report('me', campaigns).posts.map(p => ({ ...p, synced: 1 })), sync: {} },
    }));
    await Promise.all([ui.waitForResponse('**/api/activity'), ui.click('#refresh')]);
    expect(await ui.locator('#autoSync,#older').count()).toBe(0);
    expect(scans).toHaveLength(0);
    await Promise.all([ui.waitForResponse('**/api/activity/sync'), ui.click('#syncNow')]);
    expect(scans).toHaveLength(1);
    expect(Object.keys(scans[0])).toEqual(['revision']);
    expect(errors).toEqual([]);
    await account.close();
  } finally {
    await browser?.close();
    server.kill();
    await server.exited;
  }
}, 100000);
