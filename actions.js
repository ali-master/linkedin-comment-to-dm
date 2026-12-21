'use strict';

const { filePath } = require('./media');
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
  await msg.click({ timeout: 6000 });
  const chat = page.locator('.msg-convo-wrapper:visible, .msg-thread:visible').filter({
    has: page.getByRole('heading', { name: c.name, exact: true }),
  });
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
  await send.waitFor({ timeout: 7000 });
  if (clean(await box.innerText()) !== clean(c.output.text) ||
      (c.output.attachment && !(await attachments.count()))) throw new Error('draft_mismatch');
  await send.click({ timeout: 10000 });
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
      const slug = e.querySelector('a[href*="/in/"]')?.href.match(/\/in\/([^/?#]+)/)?.[1];
      const text = e.querySelector(data.selector)?.innerText.trim();
      return (!data.id || data.id === id) && slug && decodeURIComponent(slug) === data.slug && text === data.text;
    });
    return matches.length === 1 ? matches[0] : null;
  }, { cards: sel.comment, id: c.id, slug: c.slug, text: c.text, selector: sel.commentText });
  const node = handle.asElement();
  if (!node) throw new Error('comment_not_unique');
  return node;
}

async function react(page, sel, c) {
  const node = await targetComment(page, sel, c);
  const button = await node.$('button[aria-label^="Like" i], button[aria-label^="React" i], button[aria-label^="J’aime" i]');
  if (!button || !await button.evaluate((b, [s, parent]) => b.closest(s) === parent, [sel.comment, node])) throw new Error('reaction_missing');
  if (await button.getAttribute('aria-pressed') === 'true') return;
  if (c.output.reaction === 'like') return button.click({ timeout: 3500 });
  await button.hover({ timeout: 3500 });
  const option = await node.waitForSelector('button[aria-label="' + c.output.reaction + '" i]', { timeout: 3500, strict: true });
  if (!await option.evaluate((b, [s, parent]) => b.closest(s) === parent, [sel.comment, node])) throw new Error('reaction_missing');
  await option.click({ timeout: 3500 });
}

async function reply(page, sel, c, text) {
  const node = await targetComment(page, sel, c);
  const action = await node.evaluateHandle((e, selector) => [...e.querySelectorAll('button')].find(b =>
    b.closest(selector) === e && /^(reply|répondre)\b/i.test(b.getAttribute('aria-label') || b.innerText.trim())), sel.comment);
  if (!action.asElement()) throw new Error('reply_missing');
  await action.asElement().click({ timeout: 3500 });
  const editor = await node.waitForSelector('[contenteditable="true"]', { timeout: 5000, strict: true });
  if (!await editor.evaluate((e, [s, parent]) => e.closest(s) === parent, [sel.comment, node])) throw new Error('editor_missing');
  await insert(page, editor, text);
  const submit = await node.waitForSelector(sel.replySubmit + ', button[type="submit"]', { timeout: 5000, strict: true });
  if (!await submit.evaluate((e, [s, parent]) => e.closest(s) === parent, [sel.comment, node])) throw new Error('reply_missing');
  await submit.click({ timeout: 4500 });
}

module.exports = { compose, sendDM, react, reply };
