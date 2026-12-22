import { readRows, inPost } from './linkedin-content.js';
import { filePath } from './media.js';
const clean = value => value.replace(/\s+/g, ' ').trim();

async function insert(page, editor, text) {
  await editor.focus();
  const empty = await editor.evaluate(e => e.getRootNode().activeElement === e && !e.textContent.trim());
  if (!empty) throw new Error('existing_draft');
  await page.keyboard.insertText(text);
  if (clean(await editor.innerText()) !== clean(text)) throw new Error('draft_mismatch');
}

async function compose(page, sel, c, marker) {
  const { text, attachment } = c.output;
  if (!text.trim()) throw new Error('empty_message');
  if (decodeURIComponent(new URL(page.url()).pathname).split('/')[2] !== c.slug) throw new Error('profile_mismatch');
  const msg = page.locator(sel.topCard).first().locator('button,a').filter({ hasText: sel.messageButton }).first();
  // LinkedIn's headless profile page can expose a compose link without opening an overlay.
  const link = URL.parse(await msg.getAttribute('href'), page.url());
  const recipient = link?.searchParams.get('recipient');
  const direct = recipient && link.origin === 'https://www.linkedin.com' && link.pathname === '/messaging/compose/';
  let chat;
  if (direct) {
    await page.goto(link.href, { waitUntil: 'domcontentloaded' });
    chat = page.locator('.msg-compose-container:visible');
    const names = chat.locator('.msg-connections-typeahead__added-recipients .artdeco-pill__text');
    await names.first().waitFor({ timeout: 9000 });
    const opened = new URL(page.url());
    if (opened.origin !== link.origin || opened.searchParams.get('recipient') !== recipient ||
        await names.count() !== 1 || clean(await names.innerText()) !== clean(c.name)) {
      throw new Error('recipient_mismatch');
    }
  } else {
    await msg.click({ timeout: 6000 });
    chat = page.locator('.msg-convo-wrapper:visible, .msg-thread:visible').filter({
      has: page.getByRole('heading', { name: c.name, exact: true }),
    });
  }
  const box = chat.locator(sel.msgBox).filter({ visible: true });
  await box.waitFor({ timeout: 9000 });
  const history = chat.locator(sel.msgHistory).last();
  await history.waitFor({ state: 'attached', timeout: 6000 });
  if (marker && clean(await history.innerText()).includes(clean(marker))) return null;
  const attachments = chat.locator('.msg-form__attachment, .msg-form__attachment-preview, [data-testid="attachment-preview"], .msg-form__attachment-item').filter({ visible: true });
  if ((await box.innerText()).trim() || await attachments.count()) throw new Error('existing_draft');
  if (attachment) {
    const file = filePath(attachment);
    const inputs = chat.locator('input[type="file"]');
    const ext = attachment.id.split('.').pop();
    const group = /^(jpg|png|gif|webp)$/.test(ext) ? 'image' : ext === 'pdf' ? 'application' : 'video';
    const types = await inputs.evaluateAll(nodes => nodes.map(n => n.accept.toLowerCase()));
    let index = types.findIndex(t => t.includes(group + '/') || t.includes('.' + ext));
    if (index < 0) index = types.findIndex(t => !t || t === '*/*');
    if (index < 0) throw new Error('attachment_unavailable');
    await inputs.nth(index).setInputFiles(file);
    await attachments.first().waitFor({ state: 'visible', timeout: 20000 });
    await chat.locator('[role="progressbar"], .artdeco-loader').first().waitFor({ state: 'hidden', timeout: 90000 });
    if (await chat.getByRole('alert').count()) throw new Error('attachment_failed');
  }
  await insert(page, box, text);
  await box.blur();
  return { chat, history, box, attachments };
}

// Draft insertion deliberately has no submit action or keyboard shortcut.
async function sendDM(page, sel, c, marker) {
  const composer = await compose(page, sel, c, marker);
  if (!composer) return 'already';
  const { chat, history, box, attachments } = composer;
  const send = chat.locator(sel.msgSend).filter({ visible: true });
  const enterHint = chat.locator('form.msg-form').getByText('Press Enter to Send', { exact: true });
  const useEnter = !(await send.count()) && await enterHint.isVisible();
  if (!useEnter) await send.waitFor({ timeout: 7000 });
  if (clean(await box.innerText()) !== clean(c.output.text) ||
      (c.output.attachment && !(await attachments.count()))) throw new Error('draft_mismatch');
  if (useEnter) await box.press('Enter');
  else await send.click({ timeout: 10000 });
  const confirmed = await history.evaluate((el, expected) => new Promise(resolve => {
    const check = () => {
      if (el.innerText.replace(/\s+/g, ' ').includes(expected)) finish(true);
    };
    const observer = new MutationObserver(check);
    const timer = setTimeout(() => finish(false), 7000);
    function finish(ok) { clearTimeout(timer); observer.disconnect(); resolve(ok); }
    observer.observe(el, { childList: true, subtree: true, characterData: true });
    check();
  }), clean(c.output.text));
  if (!confirmed) throw new Error('delivery_unconfirmed');
  const close = chat.getByRole('button', { name: sel.msgClose }).first();
  if (await close.isVisible()) await close.click({ timeout: 1200 }).catch(() => {});
  return 'sent';
}

async function targetComment(page, sel, c) {
  const handle = await page.evaluateHandle(data => {
    const els = [...document.querySelectorAll(data.cards)];
    const matches = els.filter(e => {
      const id = e.getAttribute('data-id') || e.getAttribute('componentkey') || '';
      const actor = [...e.querySelectorAll('a[href*="/in/"],a[href*="/company/"]')].find(a =>
        a.closest(data.cards) === e && !a.closest(data.selector));
      const slug = actor?.pathname.match(/^\/in\/([^/]+)/)?.[1];
      const text = e.querySelector(data.selector)?.innerText.trim();
      return (!data.id || data.id === id) && slug && decodeURIComponent(slug) === data.slug && text === data.text;
    });
    return matches.length === 1 ? matches[0] : null;
  }, { cards: inPost(page, sel.comment), id: c.id, slug: c.slug, text: c.text, selector: sel.commentText });
  const node = handle.asElement();
  if (!node) throw new Error('comment_not_unique');
  return node;
}

async function react(page, sel, c) {
  const node = await targetComment(page, sel, c);
  const button = await node.$('button[aria-label^="Like" i], button[aria-label^="React" i], button[aria-label^="J’aime" i], ' +
    '[role="button"]:has(svg[id^="thumbs-up-outline-"]), [role="button"]:has(svg[id*="-consumption-feed-"])');
  if (!button || !await button.evaluate((b, [s, parent]) => b.closest(s) === parent, [sel.comment, node])) throw new Error('reaction_missing');
  const selected = 'svg[id*="-consumption-feed-"]';
  if (await button.getAttribute('aria-pressed') === 'true' || await button.$(selected)) return;
  if (c.output.reaction === 'like') {
    const icon = await button.$('svg[id^="thumbs-up-outline-"]');
    await button.click({ timeout: 3500 });
    if (icon) await node.waitForSelector('[role="button"] ' + selected, { timeout: 5000 });
    return;
  }
  await button.hover({ timeout: 3500 });
  const option = await node.waitForSelector('button[aria-label="' + c.output.reaction + '" i]', { timeout: 3500, strict: true });
  if (!await option.evaluate((b, [s, parent]) => b.closest(s) === parent, [sel.comment, node])) throw new Error('reaction_missing');
  await option.click({ timeout: 3500 });
}

async function reply(page, sel, c, text, owner) {
  async function posted() {
    const rows = await page.$$eval(inPost(page, sel.comment), readRows, {
      threaded: true, comment: sel.comment, commentName: sel.commentName, commentText: sel.commentText,
    });
    return rows.some(r => r.parentId === c.id && r.slug === owner &&
      [clean(text), clean(c.name + ' ' + text)].includes(clean(r.text)));
  }
  if (owner && c.id && await posted()) return;
  const node = await targetComment(page, sel, c);
  const action = await node.evaluateHandle((e, selector) => [...e.querySelectorAll('button')].find(b =>
    b.closest(selector) === e && /^(reply|répondre)\b/i.test(b.getAttribute('aria-label') || b.innerText.trim())), sel.comment);
  if (!action.asElement()) throw new Error('reply_missing');
  await action.asElement().click({ timeout: 3500 });
  // The flat comment list inserts a separate reply composer just after the selected row.
  if (await node.evaluate(e => !!e.closest('[componentkey*="pagedCommentsContainer"]'))) {
    const editor = (await page.waitForFunction(([parent, selector]) => {
      const list = parent.closest('[componentkey*="pagedCommentsContainer"]');
      const box = document.activeElement;
      if (!list?.contains(box) || !box.matches('[contenteditable="true"]') || box.closest(selector)) return;
      const preceding = [...list.querySelectorAll(selector)].filter(row =>
        row.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (preceding.at(-1) === parent) return box;
    }, [node, sel.comment], { timeout: 5000 })).asElement();
    const prefix = await editor.evaluate(e => {
      const mentions = e.querySelectorAll('[data-type="mention"]');
      return mentions.length === 1 ? mentions[0].innerText.trim() : null;
    });
    if (!prefix || prefix !== c.name || clean(await editor.innerText()) !== prefix)
      throw new Error('reply_recipient_or_draft_mismatch');
    await editor.press('End');
    await page.keyboard.insertText(' ' + text);
    if (clean(await editor.innerText()) !== clean(prefix + ' ' + text)) throw new Error('draft_mismatch');
    const submit = await editor.evaluateHandle(e => {
      for (let box = e.parentElement; box && !box.matches('[componentkey*="pagedCommentsContainer"]'); box = box.parentElement) {
        if (box.querySelectorAll('[contenteditable="true"]').length !== 1) return null;
        const buttons = [...box.querySelectorAll('button')].filter(b => /^(reply|répondre)$/i.test(b.innerText.trim()));
        if (buttons.length) return buttons.length === 1 ? buttons[0] : null;
      }
    });
    if (!submit.asElement()) throw new Error('reply_missing');
    await submit.asElement().click({ timeout: 4500 });
    if (owner && c.id) {
      for (let i = 0; i < 10; i++) {
        await Bun.sleep(450);
        if (await posted()) return;
      }
      throw new Error('reply_unconfirmed');
    }
    return;
  }
  const editor = await node.waitForSelector('[contenteditable="true"]', { timeout: 5000, strict: true });
  if (!await editor.evaluate((e, [s, parent]) => e.closest(s) === parent, [sel.comment, node])) throw new Error('editor_missing');
  await insert(page, editor, text);
  const submit = await node.waitForSelector(sel.replySubmit + ', button[type="submit"]', { timeout: 5000, strict: true });
  if (!await submit.evaluate((e, [s, parent]) => e.closest(s) === parent, [sel.comment, node])) throw new Error('reply_missing');
  await submit.click({ timeout: 4500 });
}

export { compose, sendDM, react, reply };
