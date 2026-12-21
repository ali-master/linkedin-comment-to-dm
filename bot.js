#!/usr/bin/env bun
/**
 * LinkedIn comment-to-DM bot (Playwright)
 *
 * Pour chaque post de config.json :
 *  1. ouvre le post, charge tous les commentaires
 *  2. garde ceux qui contiennent le mot-clé (une seule fois par personne)
 *  3. visite le profil de chaque personne :
 *     - déjà en relation        -> DM avec la ressource
 *     - t'a envoyé une invitation -> accepte puis DM
 *     - pas en relation          -> invitation (sans note)
 *     - invitation en attente    -> on repassera plus tard
 *  4. répond sous les commentaires traités
 *
 *  bun run dry    -> simulation (visite les profils, n'envoie rien)
 *  bun run start      -> un passage
 *  bun run watch  -> tourne en boucle toutes les 12-20 min
 */
import { $ } from 'bun';
import * as queue from './queue.js';
import * as actions from './actions.js';
import { launch } from './browser.js';
import { loadConfig, loadState, writeJson, statePath, leadsPath as LEADS_PATH, privateTemp, root } from './storage.js';
import { postKeyOf, validPosts, fill } from './campaigns.js';

const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const sleep = Bun.sleep;
const pause = (min = 800, max = 2200) => sleep(rand(min, max));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const today = () => new Date().toISOString().slice(0, 10);
const ts = () => new Date().toLocaleTimeString('fr-FR');
const log = (...a) => console.log(`[${ts()}]`, ...a);

async function appendLead(row) {
  const header = 'date,post,nom,slug,profil,statut,commentaire\n';

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/\s+/g, ' ').trim()}"`;
  const line = [new Date().toISOString(), row.post, row.name, row.slug,
    `https://www.linkedin.com/in/${row.slug}/`, row.status, row.text].map(esc).join(',');
  if (!await Bun.file(LEADS_PATH).exists()) {
    const temp = await privateTemp(root);
    await Bun.write(temp, header);
    await $`mv ${temp} ${LEADS_PATH}`;
  }
  await $`printf "%s" ${line + '\n'} >> ${LEADS_PATH}`;
}

// Un commentaire qui pose une vraie question (ou qui ouvre une discussion) mérite une réponse humaine :
// le bot envoie quand même la ressource en DM, mais ne colle pas de réponse automatique dessous.
function needsHumanReply(cfg, text) {
  const rule = cfg.humanReply || { onQuestion: true, minWords: 25 };
  if (rule.enabled === false) return false;
  const words = (text || '').trim().split(/\s+/).filter(Boolean).length;
  return (rule.onQuestion !== false && /[?؟]/.test(text || '')) || (rule.minWords && words >= rule.minWords);
}

function inActiveHours(cfg) {
  const [start, end] = cfg.activeHours || [0, 24];
  const h = new Date().getHours();
  return h >= start && h < end;
}

async function isVisible(locator) {
  return locator.isVisible().catch(() => false);
}

// ---------------------------------------------------------------- selectors
// LinkedIn change régulièrement son HTML : tout est regroupé ici pour corriger vite.
const SEL = {
  comment: 'article.comments-comment-entity, article.comments-comment-item, article[data-id^="urn:li:comment"], [componentkey^="CommentComponentReference_urn:li:comment:"]',
  commentName: '.comments-comment-meta__description-title, .comments-post-meta__name-text, .comments-comment-item__post-meta .hoverable-link-text, a[href*="/in/"] p > span > span[aria-hidden="true"]',
  commentText: '.comments-comment-item__main-content, .comments-comment-entity__content, .update-components-text, [data-testid="expandable-text-box"]',
  loadMore: /load more comments|charger plus de commentaires|afficher plus de commentaires|voir plus de commentaires|more comments/i,
  replyButton: /^(reply|répondre)/i,
  replySubmit: 'button.comments-comment-box__submit-button, button.comments-comment-box__submit-button--cr',
  replySubmitName: /^(reply|répondre|post|publier|comment|commenter)$/i,

  topCard: 'main section',
  distance: '.dist-value, .distance-badge',
  pending: /^(pending|en attente)/i,
  accept: /^(accept|accepter)/i,
  connect: /(invite .* to connect|inviter .* à rejoindre|^connect$|^se connecter$)/i,
  more: /^(more|plus)( actions| d.actions)?$/i,
  menu: '.artdeco-dropdown__content--is-open, [role="menu"]',
  sendWithoutNote: /(send without a note|envoyer sans note)/i,
  sendInvite: /^(send|envoyer)( now| maintenant)?$/i,
  messageButton: /^\s*(message|envoyer un message)\b/i,

  msgBox: '.msg-form__contenteditable[contenteditable="true"]',
  msgSend: 'button.msg-form__send-button, button.msg-form__send-btn',
  msgHistory: '.msg-s-message-list-content, .msg-s-message-list',
  msgClose: /(close your conversation|fermer votre conversation|close conversation|fermer la conversation)/i,
};

// ---------------------------------------------------------------- post page
async function ensureLoggedIn(page) {
  await page.goto('https://www.linkedin.com/feed/', { waitUntil: 'domcontentloaded' });
  if (/\/(login|checkpoint|authwall|uas\/login)/.test(page.url())) {
    throw new Error('SESSION_EXPIRED');
  }
}

async function openPost(page, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (/\/(login|checkpoint|authwall|uas\/login)/.test(page.url())) throw new Error('SESSION_EXPIRED');
  await page.waitForSelector(SEL.comment, { timeout: 6500 }).catch(() => {});
  await loadAllComments(page);
}

async function loadAllComments(page) {
  for (let i = 0; i < 40; i++) {
    const btn = page.locator('button').filter({ hasText: SEL.loadMore }).first();
    if (!(await isVisible(btn))) {
      await page.mouse.wheel(0, rand(1500, 2500));
      await pause(900, 1600);
      if (!(await isVisible(btn))) break;
    }
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    const n = await page.locator(SEL.comment).count();
    await btn.click({ timeout: 3000 }).catch(() => {});
    await page.locator(SEL.comment).nth(n).waitFor({ state: 'attached', timeout: 3500 }).catch(() => {});
    if (await page.locator(SEL.comment).count() <= n) break;
  }
}

async function extractComments(page, threaded = false) {
  return page.$$eval(SEL.comment, (els, s) => {
    const idOf = el => el?.getAttribute('data-id') || el?.getAttribute('componentkey') || '';
    const branches = new Map();
    function parentOf(el, avatar) {
      const explicit = el.getAttribute('data-parent-id') || el.getAttribute('data-parent-comment-id');
      if (explicit) return explicit;
      const enclosing = el.parentElement?.closest(s.comment);
      if (enclosing) return idOf(enclosing) || null;

      // LinkedIn also renders a flat thread with an indented profile link on each reply.
      const list = el.closest('[componentkey*="pagedCommentsContainer"],[data-testid*="commentList"],.comments-comments-list') || el.parentElement;
      if (!branches.has(list)) branches.set(list, []);
      const stack = branches.get(list);
      let level = Number(el.getAttribute('aria-level')) || 1;
      if (!el.hasAttribute('aria-level') && el.hasAttribute('componentkey') && avatar) {
        const box = el.getBoundingClientRect();
        const link = avatar.getBoundingClientRect();
        const inset = getComputedStyle(el).direction === 'rtl' ? box.right - link.right : link.left - box.left;
        // The current layout uses a 12px gutter and 40px per visible reply level.
        level = 1 + Math.max(0, Math.round((inset - 12) / 40));
      }
      while (stack.length && stack.at(-1).level >= level) stack.pop();
      const parent = stack.at(-1)?.id || null;
      stack.push({ level, id: idOf(el) });
      return parent;
    }
    return els.map((el) => {
      const a = el.querySelector('a[href*="/in/"]');
      const href = a ? a.href : '';
      const m = href.match(/\/in\/([^/?#]+)/);
      const nameEl = el.querySelector(s.commentName) || el.querySelector('a[href*="/in/"] p');
      const textEl = el.querySelector(s.commentText);
      const rawName = (nameEl ? nameEl.innerText : (a ? a.innerText : '')) || '';
      const name = rawName.split('\n').map((x) => x.trim()).filter(Boolean)[0] || '';
      return {
        id: idOf(el),
        ...(s.threaded ? { parentId: parentOf(el, a) } : {}),
        slug: m ? decodeURIComponent(m[1]) : null,
        name: name.replace(/\s*[•·].*$/, '').trim(),
        text: (textEl ? textEl.innerText : '').trim(),
      };
    });
  }, { threaded, comment: SEL.comment, commentName: SEL.commentName, commentText: SEL.commentText });
}

async function replyToComment(page, c, text) {
  await actions.reply(page, SEL, c, text);
  return true;
}

// ---------------------------------------------------------------- profile page
async function openProfile(page, slug) {
  await page.goto(`https://www.linkedin.com/in/${slug}/`, { waitUntil: 'domcontentloaded' });
  if (/\/(login|checkpoint|authwall|uas\/login)/.test(page.url())) throw new Error('SESSION_EXPIRED');
  await page.locator(SEL.topCard).first().waitFor({ timeout: 20000 });
}

async function readMoreMenu(page, top) {
  const more = top.getByRole('button', { name: SEL.more }).first();
  if (!(await isVisible(more))) return '';
  await more.click();
  await pause(600, 1200);
  const text = await page.locator(SEL.menu).first().innerText().catch(() => '');
  await page.keyboard.press('Escape');
  await pause(300, 700);
  return text;
}

// -> 'connected' | 'pending' | 'incoming' | 'not_connected' | 'unknown'
async function getRelation(page) {
  const top = page.locator(SEL.topCard).first();
  const btn = (re) => top.getByRole('button', { name: re }).first();
  if (await isVisible(btn(SEL.pending))) return 'pending';
  if (await isVisible(btn(SEL.accept))) return 'incoming';
  const connectLink = top.getByRole('link', { name: SEL.connect }).first();
  if (await isVisible(btn(SEL.connect)) || await isVisible(connectLink)) return 'not_connected';
  const dist = (await top.locator(SEL.distance).first().innerText({timeout: 600}).catch(() => '')).trim();
  if (!dist && /^(1st|1er)$/im.test(await top.innerText())) return 'connected';
  if (/^(1st|1er)/i.test(dist)) return 'connected';
  const menu = await readMoreMenu(page, top);
  if (/(remove connection|retirer la relation|supprimer la relation)/i.test(menu)) return 'connected';
  if (/(pending|en attente|withdraw|retirer l.invitation)/i.test(menu)) return 'pending';
  if (/(^|\n)\s*(connect|se connecter)\s*($|\n)/i.test(menu)) return 'not_connected';
  return 'unknown';
}

async function acceptInvite(page) {
  const top = page.locator(SEL.topCard).first();
  await top.getByRole('button', { name: SEL.accept }).first().click();
  await pause(2000, 3500);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await pause(2000, 3500);
  return (await getRelation(page)) === 'connected';
}

async function sendInvite(page) {
  const top = page.locator(SEL.topCard).first();
  let connect = top.getByRole('button', { name: SEL.connect }).first();
  if (!(await isVisible(connect))) {
    await top.getByRole('button', { name: SEL.more }).first().click();
    await pause(600, 1200);
    const menu = page.locator(SEL.menu).first();
    connect = menu.getByRole('button', { name: SEL.connect }).first();
    if (!(await isVisible(connect))) connect = menu.getByText(/^(connect|se connecter)$/i).first();
  }
  await connect.click();
  await pause(1200, 2200);
  const dialog = page.getByRole('dialog').last();
  const noNote = dialog.getByRole('button', { name: SEL.sendWithoutNote }).first();
  const send = dialog.getByRole('button', { name: SEL.sendInvite }).first();
  if (await isVisible(noNote)) await noNote.click();
  else if (await isVisible(send)) await send.click();
  else { await page.keyboard.press('Escape'); return false; } // ex : LinkedIn demande l'email
  await pause(1500, 2500);
  return (await getRelation(page)) === 'pending';
}

async function prepareDraft(context, c) {
  const page = await context.newPage();
  try {
    await openProfile(page, c.slug);
    if (await getRelation(page) !== 'connected') throw new Error('not_connected');
    const result = await actions.compose(page, SEL, c, c.output.text);
    if (!result) throw new Error('already_received');
    await page.bringToFront();
  } catch (e) {
    await page.close().catch(() => {});
    throw e;
  }
}

async function sendDM(page, text, marker, recipient) {
  if (!recipient) throw new Error('verified_recipient_required');
  return actions.sendDM(page, SEL, { ...recipient, output: { ...recipient.output, text } }, marker);
}

// ---------------------------------------------------------------- main run
// overrides : { dryRun, posts } envoyés par n8n (POST /run) pour remplacer config.json le temps d'un passage.
// Renvoie un rapport structuré : ce qui a été vu et fait, personne par personne.
async function runOnce(context, { dryRunFlag = false, overrides = {}, config } = {}) {
  const cfg = { ...(config ?? await loadConfig()) };
  if (Array.isArray(overrides.posts) && overrides.posts.length) cfg.posts = overrides.posts;

  if (!validPosts(cfg.posts)) throw new Error('Invalid campaign configuration');
  const dry = dryRunFlag || overrides.dryRun === true || cfg.dryRun !== false;
  const page = await context.newPage();
  try {
    return await processPosts(page, cfg, dry, !dryRunFlag && !overrides.posts);
  } finally {
    await page.close().catch(() => {});
  }
}

async function processPosts(page, cfg, dry, persist) {
  const report = { startedAt: new Date().toISOString(), dryRun: dry, skipped: null, posts: [], events: [], counters: null };
  const event = (post, c, action, detail = '') => report.events.push({
    post, action, name: c.name || '', slug: c.slug, profileUrl: `https://www.linkedin.com/in/${c.slug}/`, comment: c.text, detail,
  });
  if (!cfg.posts.some(p => p.active !== false)) {
    report.skipped = 'no_active_posts';
    return report;
  }
  const outsideHours = !dry && !inActiveHours(cfg);
  if (outsideHours && !cfg.posts.some(p => p.mode !== 'auto' && p.active !== false)) {
    log(`⏸  Hors plage horaire (${cfg.activeHours.join('h-')}h), rien à faire.`);
    report.skipped = 'outside_active_hours';
    return report;
  }

  const state = await loadState();
  const day = today();
  state.daily[day] = state.daily[day] || { dm: 0, invite: 0 };
  const counters = state.daily[day];
  const batches = [];

  log(dry ? '🧪 DRY RUN : rien ne sera envoyé.' : '🚀 Passage réel.');
  await ensureLoggedIn(page);

  for (const post of cfg.posts.filter((p) => p.active !== false)) {
    if (outsideHours && post.mode === 'auto') continue;
    const postKey = postKeyOf(post.url);
    log(`📄 Post ${postKey} | mot-clé « ${post.keyword} »`);
    await openPost(page, post.url);

    const all = await extractComments(page);
    const draft = post.mode !== 'auto';
    const batch = queue.ingest(post, all, cfg, state, persist && (draft || !dry));
    const todo = draft ? [] : batch.pending || queue.pending(post, cfg, state);
    report.posts.push({ post: postKey, url: post.url, keyword: post.keyword, comments: all.length,
      matches: batch.count, toProcess: todo.length, drafts: draft ? batch.added : 0 });
    if (!draft && !outsideHours) batches.push({ post, postKey, todo });
  }

  // Collect every campaign before spending time in individual conversations.
  for (const { post, postKey, todo } of batches) {
    const replies = [];
    let visits = 0;
    for (const c of todo) {
      if (visits >= (cfg.maxProfileVisitsPerRun || 15)) { log('   Limite de visites atteinte pour ce passage.'); break; }
      const key = `${postKey}|${c.slug}`;
      if (state.delivered[key]) continue;
      if (!dry && (counters.dm >= cfg.dailyMaxDMs || !inActiveHours(cfg) || day !== today())) break;

      if (visits > 0) {
        const [min, max] = cfg.delayBetweenPeopleSeconds || [40, 110];
        await sleep((cfg.gapSeconds || rand(min, max)) * 1000);
        if (!dry && (!inActiveHours(cfg) || day !== today())) break;
      }

      visits++;
      try {
        await openProfile(page, c.slug);
        if (!dry) state.checked[key] = new Date().toISOString(); // un dry run ne modifie pas la mémoire
        let rel = await getRelation(page);
        log(`   👤 ${c.name || c.slug} -> ${rel}`);

        if (rel === 'incoming') {
          if (!cfg.acceptIncomingInvites) { event(postKey, c, 'invite_ignored'); continue; }
          if (dry) { event(postKey, c, 'would_accept_and_dm'); continue; }
          rel = (await acceptInvite(page)) ? 'connected' : 'unknown';
          log(`      invitation acceptée -> ${rel}`);
          event(postKey, c, 'invite_accepted', rel);
        }

        if (rel === 'connected') {
          if (dry) { log('      (dry) enverrait le DM'); event(postKey, c, 'would_dm', c.output.text); continue; }
          if (counters.dm >= cfg.dailyMaxDMs) { log('   Quota DM du jour atteint.'); event(postKey, c, 'daily_dm_limit'); break; }
          const text = c.output.text;
          const res = await sendDM(page, text, post.dm || c.output.branch >= 0 ? text : post.resourceUrl, c);
          event(postKey, c, res === 'sent' ? 'dm_sent' : res === 'already' ? 'already_received' : 'dm_failed');
          if (res === 'sent' || res === 'already') {
            state.delivered[key] = new Date().toISOString();
            if (res === 'sent') {
              state.messages[key] = text;
              counters.dm++;
              replies.push({ c, key, type: 'dm' });
            }
            await writeJson(statePath, state);
            if (persist) queue.complete(postKey, c.slug);
            await appendLead({ post: postKey, name: c.name, slug: c.slug, status: res === 'sent' ? 'dm_envoye' : 'deja_recu', text: c.text });
          }
        } else if (rel === 'pending') {
          if (!state.invited[key]) state.invited[key] = new Date().toISOString();
          log('      invitation en attente, on repassera.');
          event(postKey, c, 'invite_pending');
        } else if (rel === 'not_connected') {
          if (state.invited[key]) { log('      déjà invité(e) mais plus en attente (refus ?), on laisse.'); event(postKey, c, 'invite_declined'); continue; }
          if (dry) { log('      (dry) enverrait une invitation'); event(postKey, c, 'would_invite'); continue; }
          if (counters.invite >= cfg.dailyMaxInvites) { log('   Quota invitations du jour atteint.'); event(postKey, c, 'daily_invite_limit'); continue; }
          const ok = await sendInvite(page);
          log(`      invitation -> ${ok ? 'envoyée' : 'échec'}`);
          event(postKey, c, ok ? 'invited' : 'invite_failed');
          if (ok) {
            state.invited[key] = new Date().toISOString();
            counters.invite++;
            replies.push({ c, key, type: 'invite' });
            await appendLead({ post: postKey, name: c.name, slug: c.slug, status: 'invite', text: c.text });
          }
        } else {
          event(postKey, c, 'unknown_relation');
        }
      } catch (e) {
        if (e.message === 'SESSION_EXPIRED') throw e;
        log(`      ⚠️  erreur sur ${c.slug} : ${e.message.split('\n')[0]}`);
        event(postKey, c, 'error', e.message.split('\n')[0]);
      } finally {
        if (!dry) await writeJson(statePath, state);
      }
    }

    const publicActions = replies.filter(r => cfg.replyToComments ||
      r.type === 'dm' && (r.c.output.reply || r.c.output.reaction));
    if (dry || !publicActions.length) continue;
    await openPost(page, post.url);
    for (const { c, key, type } of publicActions) {
      const rkey = key + '|' + type;
      if (type === 'dm' && c.output.reaction && !state.replied[key + '|reaction']) {
        try {
          await actions.react(page, SEL, c);
          state.replied[key + '|reaction'] = new Date().toISOString();
          await writeJson(statePath, state);
          event(postKey, c, 'reacted', c.output.reaction);
        } catch { event(postKey, c, 'reaction_failed'); }
      }
      const custom = type === 'dm' && c.output.reply;
      if (state.replied[rkey] || (!cfg.replyToComments && !custom)) continue;
      if (!custom && needsHumanReply(cfg, c.text)) {
        event(postKey, c, 'needs_human_reply', type);
        continue;
      }
      const template = type === 'dm' ? cfg.messages.replyDm : cfg.messages.replyInvite;
      const text = custom || fill(pick(template), { firstName: c.name.split(' ')[0] });
      try {
        await replyToComment(page, c, text);
        state.replied[rkey] = new Date().toISOString();
        await writeJson(statePath, state);
        event(postKey, c, 'comment_replied', type);
      } catch { event(postKey, c, 'reply_failed'); }
    }
  }
  log(`✅ Fini. Aujourd'hui : ${counters.dm} DM, ${counters.invite} invitations.`);
  report.counters = { date: day, ...counters };
  report.finishedAt = new Date().toISOString();
  return report;
}

async function main() {
  const args = Bun.argv.slice(2);
  const watch = args.includes('--watch');
  const dryRunFlag = args.includes('--dry-run');
  const cfg = await loadConfig();
  const context = await launch({ headless: cfg.headless === true || Bun.env.HEADLESS === "true" });
  let stopping = false;
  let timer, wake;
  const stop = async () => {
    stopping = true;
    clearTimeout(timer);
    log('Arrêt.');
    await context.close().catch(() => {});
    wake?.();
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  do {
    try {
      await runOnce(context, { dryRunFlag });
    } catch (e) {
      if (e.message === 'SESSION_EXPIRED') {
        log('🔒 Session LinkedIn expirée ou checkpoint. Lance « bun run login » puis relance.');
        break;
      }
      log('⚠️  Erreur :', e.message);
    }
    if (!watch || stopping) break;
    const current = await loadConfig();
    const [wMin, wMax] = current.watchIntervalMinutes || [12, 20];
    const wait = current.pollSeconds ? current.pollSeconds / 60 : rand(wMin, wMax);
    log(`😴 Prochain passage dans ${wait} min (Ctrl+C pour arrêter).`);
    if (stopping) break;
    await new Promise(resolve => {
      wake = resolve;
      timer = setTimeout(resolve, wait * 60e3);
    });
  } while (!stopping);

  await context.close().catch(() => {});
}

if (import.meta.main) await main();

export { extractComments, getRelation, sendDM, sendInvite, acceptInvite, replyToComment, loadAllComments, prepareDraft, runOnce, SEL };
