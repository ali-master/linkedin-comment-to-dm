'use strict';

const $ = id => document.getElementById(id);
const number = n => n.toLocaleString('fa-IR');
const date = value => new Date(value).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' });
const flags = ['autoRun', 'dryRun', 'replyToComments', 'acceptIncomingInvites'];
let data, index, token = '', timeout;
const errors = {
  invalid_token: 'توکن معتبر نیست.',
  invalid_posts: 'لینک پست، متن و لینک منبع را بررسی کنید. پست تکراری مجاز نیست.',
  invalid_settings: 'برای اجرای واقعی شناسه پروفایل خود را وارد کنید.',
  stale_config: 'تنظیمات تغییر کرده است. صفحه را به‌روزرسانی کنید.',
  already_running: 'اجرای قبلی هنوز تمام نشده است.',
  session_expired: 'ابتدا با npm run login وارد لینکدین شوید.',
  server_error: 'اجرا ناموفق بود. گزارش سرور را بررسی کنید.',
};

function notify(message) {
  const toast = $('toast');
  (document.querySelector('dialog[open]') || document.body).append(toast);
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(timeout);
  timeout = setTimeout(() => { toast.hidden = true; }, 5000);
}

async function api(url, method = 'GET', body) {
  const res = await fetch(url, { method, headers: { 'x-bot-token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body) });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

function el(tag, text, cls = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

function button(label, fn, cls) {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = fn;
  return b;
}

function empty(title, note) {
  const box = el('div', '', 'empty');
  box.append(el('h3', title), el('p', note));
  return box;
}

function render() {
  document.querySelector('main').hidden = false;
  $('mode').textContent = data.dryRun ? 'قفل ارسال روشن' : 'قفل ارسال باز';
  $('mode').classList.toggle('live', !data.dryRun);
  $('notice').hidden = !data.dryRun;
  $('run').disabled = data.busy || !data.posts.some(p => p.active !== false);
  $('run').textContent = data.posts.some(p => p.mode === 'auto' && p.active !== false) && !data.dryRun ? 'اجرای واقعی' : 'بررسی کامنت‌ها';
  $('status').textContent = data.busy ? 'در حال بررسی کامنت‌ها…' :
    data.nextRun ? 'بررسی بعدی در ' + date(data.nextRun) : data.autoRun ? 'در انتظار کمپین فعال' : 'اجرای خودکار خاموش است';
  if (data.lastRun) $('status').textContent += ' · آخرین اجرا ' + date(data.lastRun.at) +
    (!data.lastRun.ok ? ' (خطا)' : data.lastRun.skipped ? ' (بدون اجرا)' : '');
  const sent = data.history.filter(r => r.statut === 'dm_envoye');
  const invites = data.history.filter(r => r.statut === 'invite');
  $('count').textContent = number(data.posts.filter(p => p.active !== false).length);
  $('sent').textContent = number(sent.length);
  $('invites').textContent = number(invites.length);
  $('people').textContent = number(new Set(sent.map(r => r.slug)).size);
  const auto = p => p.mode === 'auto';
  const prev = $('draftPost').value;
  $('draftPost').replaceChildren();
  $('ready').textContent = number(data.posts.reduce((sum,p,i) => sum + (auto(p) ? 0 : data.queued[i]), 0));
  const stats = new Map();
  for (const r of data.history) {
    if (!stats.has(r.post)) stats.set(r.post, { dm_envoye: 0, invite: 0 });
    if (r.statut === 'invite' || r.statut === 'dm_envoye') stats.get(r.post)[r.statut]++;
  }
  $('list').replaceChildren();
  const selected = $('filter').value;
  $('filter').replaceChildren(new Option('همه پست‌ها', ''));
  data.posts.forEach((post, i) => {
    const key = data.keys[i];
    const label = post.title || 'پست ' + key;
    $('filter').add(new Option(label, key));
    if (!auto(post)) $('draftPost').add(new Option(label + ' · ' + number(data.queued[i]), i));
    const row = el('div', '', 'row');
    const info = el('div', '', 'info');
    const link = el('a', label);
    link.href = post.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const tags = el('div', '', 'tags');
    const keys = [post.keyword].flat().filter(Boolean);
    for (const k of keys.length ? keys : ['همه کامنت‌ها']) tags.append(el('span', k, 'tag'));
    tags.prepend(el('span', auto(post) ? 'ارسال خودکار' : 'فقط پیش‌نویس', auto(post) ? 'pill live' : 'pill'));
    if (post.rules?.length) tags.append(el('span', number(post.rules.length) + ' شرط', 'tag'));
    info.append(link, tags);
    const pending = number(data.queued[i]);
    if (auto(post)) row.append(el('small', pending + ' در صف'));
    else row.append(button(pending + ' پیش‌نویس', () => { $('draftPost').value = i; $('drafts').click(); }, 'mini'));
    const active = post.active !== false;
    row.append(info, el('span', number(stats.get(key)?.dm_envoye || 0) + ' دایرکت', 'stat'),
      el('span', number(stats.get(key)?.invite || 0) + ' دعوت', 'stat'),
      button(active ? 'فعال' : 'متوقف', () => {
        const posts = data.posts.slice();
        posts[i] = { ...post, active: !active };
        save({ posts });
      }, active ? 'pill' : 'pill off'), button('ویرایش', () => edit(i)));
    row.querySelector('button.pill').title = active ? 'توقف کمپین' : 'فعال کردن کمپین';
    $('list').append(row);
  });
  if (!data.posts.length) {
    const box = empty('اولین کمپین را بسازید', 'لینک پست، کلمات کلیدی و متن دایرکت را مشخص کنید.');
    box.classList.add('welcome');
    const flow = el('div', '', 'flow');
    for (const [a,b] of [['کامنت', 'لینک رو می‌فرستی؟'], ['شرط اول', 'شامل «لینک»'], ['پیش‌نویس', 'سلام سارا جان 👋']]) {
      const node = el('div');
      node.append(el('small', a), el('b', b));
      flow.append(node);
    }
    const copy = el('div');
    copy.append(...box.children, button('امتحان نمونه دوشرطی ←', () => edit(-1, true), 'primary'));
    box.append(copy, flow);
    $('list').append(box);
  }
  $('filter').value = selected;
  if ($('filter').selectedIndex < 0) $('filter').selectedIndex = 0;
  $('draftPost').value = prev;
  if ($('draftPost').selectedIndex < 0 && $('draftPost').options.length) $('draftPost').selectedIndex = 0;
  if (!$('inbox').hidden) loadDrafts();
  if (!$('history').hidden) historyRows();
}

function historyRows() {
  $('rows').replaceChildren();
  for (const row of data.history) {
    if ($('filter').value && $('filter').value !== row.post) continue;
    const box = el('div', '', 'row');
    const info = el('div', '', 'info');
    const post = data.posts[data.keys.indexOf(row.post)];
    info.append(el('b', row.nom + ' · ' + (post?.title || row.post)), el('p', row.commentaire));
    if (row.message) info.append(el('div', row.message, 'msg'));
    const status = { dm_envoye: 'دایرکت ارسال شد', invite: 'دعوت ارسال شد', deja_recu: 'قبلاً دریافت شده' };
    box.append(info, el('span', status[row.statut] || row.statut, 'pill'), el('small', date(row.date)));
    $('rows').append(box);
  }
  if (!$('rows').children.length) $('rows').append(empty('هنوز ارسالی ثبت نشده', 'ارسال‌های واقعی اینجا نمایش داده می‌شوند.'));
}

async function refresh() {
  try {
    data = await api('/api/dashboard');
    $('auth').close();
    $('token').value = '';
    render();
  } catch (e) {
    if (e.message === 'invalid_token' && !$('auth').open) return $('auth').showModal();
    notify(errors[e.message] || 'اتصال به سرور برقرار نشد.');
  }
}

async function save(changes) {
  const body = { revision: data.revision, posts: data.posts, mySlug: data.mySlug || '' };
  for (const key of flags) body[key] = !!data[key];
  try {
    data = await api('/api/dashboard', 'PUT', { ...body, ...changes });
    document.querySelector('dialog[open]')?.close();
    render();
    notify('تغییرات ذخیره شد.');
  } catch (e) {
    notify(errors[e.message] || 'ذخیره انجام نشد.');
  }
}

const reactions = {
  '': ['ـ', 'بدون واکنش'], like: ['👍', 'پسندیدن'], celebrate: ['👏', 'تبریک'], support: ['🫶', 'حمایت'],
  love: ['❤️', 'علاقه'], insightful: ['💡', 'آموزنده'], funny: ['😄', 'بامزه'],
};
const keysOf = value => value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
const asText = value => [value].flat().filter(Boolean).join('، ');
const fallback = () => ({ dm: '', reply: '', resourceUrl: '', reaction: '', attachment: null });
let model, selected, uploading = false;
function current() { return selected === -1 ? model : model.rules[selected]; }
function branchName(i) {
  return i === -1 ? (model.rules.length ? 'در غیر این صورت' : 'پاسخ پیش‌فرض') :
    (i === 0 ? 'اگر' : 'وگرنه اگر') + ' · ' + number(i + 1);
}
function branches() {
  $('branches').replaceChildren();
  for (const i of [...model.rules.keys(), -1]) {
    const b = button('', () => choose(i), 'branch');
    b.setAttribute('aria-pressed', String(i === selected));
    const label = i === -1 ? 'ELSE' : i ? 'ELSE IF' : 'IF';
    b.append(el('span', label), el('b', i === -1 ? branchName(i) : asText(model.rules[i].keyword) || 'شرط تازه'));
    $('branches').append(b);
  }
}
function choose(i) {
  selected = i;
  const action = current();
  $('condition').hidden = i < 0;
  $('branchTitle').textContent = branchName(i);
  $('up').disabled = i <= 0;
  $('down').disabled = i === model.rules.length - 1;
  $('terms').value = i < 0 ? '' : asText(action.keyword);
  $('operator').value = action.match || 'contains';
  $('dm').value = action.dm || '';
  $('dm').placeholder = i < 0 && action.dm === undefined ? 'قالب عمومی قبلی' : 'متن پیام را بنویسید…';
  $('resource').value = action.resourceUrl || '';
  $('reply').value = action.reply || '';
  $('file').value = '';
  branches();
  preview();
}
function sync() {
  model.keyword = $('match').value === 'all' ? [] : keysOf($('keywords').value);
  model.match = $('match').value === 'all' ? 'contains' : $('match').value;
  const a = current();
  if (selected !== -1) {
    a.keyword = keysOf($('terms').value);
    a.match = $('operator').value;
  }
  a.resourceUrl = $('resource').value.trim();
  a.reply = $('reply').value.trim();
  if (a.dm !== undefined || $('dm').value.trim()) a.dm = $('dm').value.trim();
}
function preview() {
  $('gate').hidden = $('match').value === 'all';
  const action = current();
  $('filename').textContent = action.attachment?.name || '＋ عکس، ویدیو یا PDF';
  $('clearFile').hidden = !action.attachment;
  for (const b of $('reactions').children) b.setAttribute('aria-pressed', String(b.dataset.id === (action.reaction || '')));
  $('modeHint').textContent = $('draft').checked ? 'فقط در صندوق پیش‌نویس ذخیره می‌شود. بدون ارسال، دعوت یا واکنش.' :
    (data.dryRun ? 'قفل ارسال روشن است. این کمپین فعلاً فقط شبیه‌سازی می‌شود.' : 'ارسال خودکار روشن است. برای افراد خارج از شبکه ممکن است دعوت ارسال شود.');
  const sample = { name: $('sampleName').value || 'سارا', text: $('sample').value };
  const output = Rules.compile(model, { dm: data.defaultDm })(sample);
  const incomplete = model.rules.some(r => !r.keyword.length) || (!$('gate').hidden && !model.keyword.length);
  $('simPath').textContent = incomplete ? 'عبارت شرط را کامل کنید' : output ? '✓ ' + branchName(output.branch) : 'این کامنت از فیلتر ورودی عبور نکرد';
  $('avatar').textContent = sample.name[0];
  $('simName').textContent = sample.name;
  $('incoming').textContent = sample.text;
  $('preview').textContent = '';
  $('publicPreview').textContent = '';
  $('attachmentPreview').textContent = '';
  if (incomplete || !output) return;
  $('preview').textContent = output.text || 'متن پیام را وارد کنید.';
  $('publicPreview').textContent = [output.reaction && reactions[output.reaction][0], output.reply].filter(Boolean).join('  ');
  if (output.attachment) $('attachmentPreview').textContent = '📎 ' + output.attachment.name;
}
function edit(i, example = false) {
  index = i;
  model = i === -1 ? { ...fallback(), keyword: [], rules: [], active: true, dm: 'سلام {firstName} جان، ممنون از کامنتت 🙏' } : structuredClone(data.posts[i]);
  model.rules ||= [];
  $('sample').value = 'لینک رو می‌فرستی؟';
  $('sampleName').value = 'سارا';
  if (example) {
    model.title = 'معرفی پروژه';
    model.rules = [
      { ...fallback(), keyword: ['لینک', 'سورس', 'source'], match: 'contains', dm: 'سلام {firstName} جان 👋\nاین هم لینک پروژه که خواسته بودی\n{resourceUrl}', resourceUrl: 'https://github.com/ali-master/linkedin-comment-to-dm', reply: 'فرستادم {firstName} جان', reaction: 'like' },
      { ...fallback(), keyword: ['ویدیو', 'آموزش', 'video'], match: 'contains', dm: 'سلام {firstName}، کدوم بخش آموزش برات جذاب‌تره؟', reaction: 'love' },
    ];
  }
  $('title').textContent = i < 0 ? 'کمپین جدید' : 'ویرایش کمپین';
  $('name').value = model.title || '';
  $('url').value = model.url || '';
  $('keywords').value = asText(model.keyword);
  $('match').value = $('keywords').value ? model.match || 'contains' : 'all';
  $('active').checked = model.active !== false;
  $('auto').checked = model.mode === 'auto';
  $('draft').checked = model.mode !== 'auto';
  $('remove').hidden = i < 0;
  choose(model.rules.length ? 0 : -1);
  $('editor').showModal();
  $('editor').scrollTop = 0;
}
$('addRule').onclick = () => {
  if (model.rules.length === 30) return notify('حداکثر ۳۰ شرط مجاز است.');
  model.rules.push({ ...fallback(), match: 'contains', keyword: [] });
  choose(model.rules.length - 1);
  $('terms').focus();
};
$('deleteRule').onclick = () => {
  if (!confirm('این شرط و پاسخ آن حذف شود؟')) return;
  model.rules.splice(selected, 1);
  choose(Math.min(selected, model.rules.length - 1));
};
for (const [id, delta] of [['up', -1], ['down', 1]]) $(id).onclick = () => {
  const idx = selected + delta;
  model.rules.splice(idx, 0, ...model.rules.splice(selected, 1));
  choose(idx);
};
for (const [id, [icon, label]] of Object.entries(reactions)) {
  const b = button(icon, () => { current().reaction = id; preview(); });
  b.dataset.id = id;
  b.title = label;
  b.setAttribute('aria-label', label);
  $('reactions').append(b);
}
$('postForm').oninput = e => {
  sync();
  if (e.target === $('terms')) branches();
  preview();
};
$('file').onchange = async () => {
  const file = $('file').files[0];
  if (!file || uploading) return;
  if (file.size > 50 * 1024 * 1024 || !file.size) return notify('حجم پیوست باید بین یک بایت و ۵۰ مگابایت باشد.');
  const action = current();
  uploading = $('savePost').disabled = $('file').disabled = true;
  $('filename').textContent = 'در حال بارگذاری…';
  try {
    const res = await fetch('/api/media', { method: 'POST', headers: { 'x-bot-token': token,
      'x-file-name': encodeURIComponent(file.name) }, body: file });
    if (!res.ok) throw new Error();
    action.attachment = await res.json();
  } catch { notify('بارگذاری انجام نشد. نوع و اندازه فایل را بررسی کنید.'); }
  finally {
    uploading = $('savePost').disabled = $('file').disabled = false;
    preview();
  }
};
$('clearFile').onclick = () => { current().attachment = null; $('file').value = ''; preview(); };
$('postForm').onsubmit = e => {
  e.preventDefault();
  if (uploading) return;
  sync();
  if (!$('gate').hidden && !model.keyword.length) return notify('یک کلمه ورودی وارد کنید.');
  for (const i of [...model.rules.keys(), -1]) {
    const a = i < 0 ? model : model.rules[i];
    const fail = text => { choose(i); notify(text); };
    if (i !== -1 && !a.keyword.length) return fail('عبارت شرط را وارد کنید.');
    if (a.dm === '') return fail('متن پیام را وارد کنید.');
    if ((a.dm + (a.reply || '')).includes('{resourceUrl}') && !a.resourceUrl) return fail('لینک منبع را وارد کنید.');
    if (a.resourceUrl && !/^https?:\/\/\S+$/i.test(a.resourceUrl)) return fail('لینک معتبر وارد کنید.');
    if (a.resourceUrl && a.dm && !a.dm.includes('{resourceUrl}') && !a.dm.includes(a.resourceUrl)) {
      return fail('برای ارسال لینک، دکمه «＋ لینک» را بزنید یا فیلد لینک را خالی کنید.');
    }
  }
  const posts = data.posts.slice();
  if ($('auto').checked && model.mode !== 'auto' &&
      !confirm('در صورت باز بودن قفل ارسال، این پست برای کامنت‌های قبلی و جدید پیام و احتمالاً دعوت می‌فرستد. ادامه می‌دهید؟')) return;
  Object.assign(model, { title: $('name').value.trim(), url: $('url').value.trim(), active: $('active').checked,
    mode: $('auto').checked ? 'auto' : 'draft' });
  if (index >= 0 && data.queued[index] && !confirm('تغییر قواعد، صف و پیش‌نویس‌های قبلی این کمپین را بازنشانی می‌کند. ذخیره شود؟')) return;
  posts[index < 0 ? posts.length : index] = model;
  save({ posts });
};
$('remove').onclick = () => {
  if (confirm('کمپین و پیش‌نویس‌های آن حذف شوند؟ تاریخچه ارسال باقی می‌ماند.')) save({ posts: data.posts.filter((_, i) => i !== index) });
};
$('settings').onclick = () => {
  if (!data) return;
  for (const key of flags) $(key).checked = data[key];
  $('poll').value = data.pollSeconds;
  $('gap').value = data.gapSeconds;
  $('mySlug').value = data.mySlug || '';
  $('interval').textContent = 'بازه قبلی هر ' + data.interval.join(' تا ') + ' دقیقه، از ساعت ' + data.activeHours.join(' تا ') + ' به وقت سرور';
  $('preferences').showModal();
};
$('prefsForm').onsubmit = e => {
  e.preventDefault();
  if (data.dryRun && !$('dryRun').checked && !confirm('ارسال واقعی پیام و دعوت برای کمپین‌های فعال مجاز شود؟')) return;
  const changes = { gapSeconds: Number($('gap').value), pollSeconds: Number($('poll').value), mySlug: $('mySlug').value.trim() };
  for (const key of flags) changes[key] = $(key).checked;
  save(changes);
};
$('run').onclick = async () => {
  if ($('run').textContent === 'اجرای واقعی' && !confirm('اجرای واقعی برای تمام پست‌های فعال آغاز شود؟')) return;
  $('run').disabled = true;
  $('status').textContent = 'در حال بررسی کامنت‌ها…';
  try {
    const result = await api('/run', 'POST', { dryRun: data.dryRun, revision: data.revision });
    $('details').replaceChildren(el('p', result.skipped === 'outside_active_hours' ? 'خارج از ساعت فعالیت سرور' :
      number(result.events.length) + ' رویداد'));
    for (const row of result.posts) $('details').append(el('p', row.post + ' · ' + number(row.matches) + ' تطبیق · ' + number(row.drafts || 0) + ' پیش‌نویس تازه'));
    for (const event of result.events) $('details').append(el('div', event.name + ' · ' + event.action + (event.action === 'would_dm' ? ' · ' + event.detail : '')));
    $('report').showModal();
  } catch (e) { notify(errors[e.message] || 'خطای اجرا'); }
  await refresh();
};
$('login').onsubmit = e => { e.preventDefault(); token = $('token').value; refresh(); };
$('auth').oncancel = e => e.preventDefault();
$('filter').onchange = historyRows;
$('refresh').onclick = refresh;
$('add').onclick = () => edit(-1);
for (const b of document.querySelectorAll('.close')) b.onclick = () => b.closest('dialog').close();
for (const b of document.querySelectorAll('[data-var]')) b.onclick = () => {
  const input = $('dm');
  input.setRangeText(b.dataset.var, input.selectionStart, input.selectionEnd, 'end');
  input.focus();
  sync();
  preview();
};
const composeErrors = {
  existing_draft: 'پیش‌نویس قبلی دست‌نخورده باقی ماند.',
  not_connected: 'اتصال درجه‌یک تأیید نشد.',
  already_received: 'این پیام از قبل در چت وجود دارد.',
  attachment_unavailable: 'این چت از نوع فایل انتخابی پشتیبانی نمی‌کند.',
};
async function compose(id, b) {
  b.disabled = true;
  try {
    await api('/api/compose', 'POST', { id, revision: data.revision });
    notify('در چت درج شد. چیزی ارسال نشد.');
  } catch (e) { notify(composeErrors[e.message] || errors[e.message] || 'درج پیام کامل نشد. چت را بررسی کنید.'); }
  finally { b.disabled = false; }
}
let cursor, requestId = 0;
async function loadDrafts(more = false) {
  const request = ++requestId;
  const post = $('draftPost').value;
  const rows = $('draftRows');
  $('more').hidden = true;
  if (!more) rows.replaceChildren();
  const none = empty('پیش‌نویسی ندارید', 'کمپین را روی «فقط پیش‌نویس» بگذارید و کامنت‌ها را بررسی کنید.');
  if (post === '') return rows.append(none);
  try {
    const { items, count } = await api('/api/drafts?post=' + post + '&rev=' + data.revision + (more ? '&before=' + cursor : ''));
    if (request !== requestId) return;
    if (!count) return rows.append(none);
    for (const item of items) {
      const row = el('div', '', 'row');
      const info = el('div', '', 'info');
      const out = item.output;
      info.append(el('b', item.name), el('p', item.text), el('div', out.text, 'msg'));
      if (out.attachment) info.append(el('small', '📎 ' + out.attachment.name));
      if (out.reaction || out.reply) info.append(el('p', (reactions[out.reaction]?.[0] || '') + ' ' + out.reply));
      row.append(info, button('کپی متن', async () => {
        try { await navigator.clipboard.writeText(out.text); notify('کپی شد.'); } catch { notify('اجازه کپی داده نشد.'); }
      }));
      if (!data.headless) row.append(button('درج در چت بدون ارسال', e => compose(item.id, e.currentTarget), 'primary'));
      rows.append(row);
      cursor = item.id;
    }
    $('more').hidden = rows.children.length >= count || !items.length;
  } catch (e) { notify(errors[e.message] || 'خطا در خواندن پیش‌نویس‌ها'); }
}
$('more').onclick = () => loadDrafts(true);
$('draftPost').onchange = () => loadDrafts();
const tabs = { campaigns: 'list', log: 'history', drafts: 'inbox' };
for (const id of Object.keys(tabs)) $(id).onclick = () => {
  for (const [key, pane] of Object.entries(tabs)) {
    $(pane).hidden = key !== id;
    $(key).setAttribute('aria-pressed', String(id === key));
  }
  if (id === 'drafts') loadDrafts();
  if (id === 'log') historyRows();
};
refresh();
