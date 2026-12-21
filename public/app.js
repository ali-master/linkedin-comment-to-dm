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
  $('mode').textContent = data.dryRun ? 'آزمایشی' : 'ارسال واقعی';
  $('mode').classList.toggle('live', !data.dryRun);
  $('notice').hidden = !data.dryRun;
  $('run').disabled = data.busy || !data.posts.some(p => p.active !== false);
  $('run').textContent = data.dryRun ? 'اجرای آزمایشی' : 'اجرای واقعی';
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
  $('list').replaceChildren();
  const selected = $('filter').value;
  $('filter').replaceChildren(new Option('همه پست‌ها', ''));
  data.posts.forEach((post, i) => {
    const key = data.keys[i];
    const label = post.title || 'پست ' + key;
    $('filter').add(new Option(label, key));
    const row = el('div', '', 'row');
    const info = el('div', '', 'info');
    const link = el('a', label);
    link.href = post.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const tags = el('div', '', 'tags');
    const keys = [post.keyword].flat().filter(Boolean);
    for (const k of keys.length ? keys : ['همه کامنت‌ها']) tags.append(el('span', k, 'tag'));
    info.append(link, tags);
    const active = post.active !== false;
    row.append(info, el('span', number(sent.filter(r => r.post === key).length) + ' دایرکت', 'stat'),
      el('span', number(invites.filter(r => r.post === key).length) + ' دعوت', 'stat'),
      button(active ? 'فعال' : 'متوقف', () => {
        const posts = data.posts.slice();
        posts[i] = { ...post, active: !active };
        save({ posts });
      }, active ? 'pill' : 'pill off'), button('ویرایش', () => edit(i)));
    row.querySelector('.pill').title = active ? 'توقف کمپین' : 'فعال کردن کمپین';
    $('list').append(row);
  });
  if (!data.posts.length) {
    const box = empty('اولین کمپین را بسازید', 'لینک پست، کلمات کلیدی و متن دایرکت را مشخص کنید.');
    box.append(button('＋ افزودن پست', () => edit(-1), 'primary'));
    $('list').append(box);
  }
  $('filter').value = selected;
  if ($('filter').selectedIndex < 0) $('filter').selectedIndex = 0;
  historyRows();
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

function preview() {
  $('preview').textContent = $('dm').value.replace(/\{firstName\}/g, 'سارا')
    .replace(/\{resourceUrl\}/g, () => $('resource').value || '…') || 'متن پیام را وارد کنید.';
  $('keywords').disabled = $('match').value === 'all';
}

function edit(i) {
  index = i;
  const post = data.posts[i] || {};
  $('title').textContent = i < 0 ? 'کمپین جدید' : 'ویرایش کمپین';
  $('name').value = post.title || '';
  $('url').value = post.url || '';
  $('keywords').value = [post.keyword].flat().filter(Boolean).join('، ');
  $('match').value = i < 0 ? 'word' : !$('keywords').value ? 'all' : post.match || 'contains';
  $('resource').value = post.resourceUrl || '';
  $('dm').value = post.dm ?? (i < 0 ? 'سلام {firstName}، ممنون از کامنتت! این هم لینک درخواستی شما:\n{resourceUrl}' : '');
  $('dm').placeholder = 'استفاده از قالب عمومی قبلی';
  $('dm').required = i < 0 || post.dm !== undefined;
  $('active').checked = post.active !== false;
  $('remove').hidden = i < 0;
  preview();
  $('editor').showModal();
  $('editor').scrollTop = 0;
}

$('postForm').oninput = preview;
$('postForm').onsubmit = e => {
  e.preventDefault();
  const posts = data.posts.slice();
  const all = $('match').value === 'all';
  const keyword = all ? [] : $('keywords').value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
  if (!all && !keyword.length) return notify('حداقل یک کلمه کلیدی وارد کنید.');
  const dm = $('dm').value.trim();
  if ($('dm').required && !dm) return notify('متن پیام را وارد کنید.');
  if (dm.includes('{resourceUrl}') && !$('resource').value) return notify('لینک منبع را وارد یا متغیر آن را حذف کنید.');
  const post = { title: $('name').value.trim(), url: $('url').value.trim(), keyword,
    match: all ? 'contains' : $('match').value, resourceUrl: $('resource').value, dm: dm || undefined, active: $('active').checked };
  posts[index < 0 ? posts.length : index] = post;
  save({ posts });
};
$('remove').onclick = () => {
  if (confirm('کمپین حذف شود؟ تاریخچه ارسال باقی می‌ماند.')) save({ posts: data.posts.filter((_, i) => i !== index) });
};
$('settings').onclick = () => {
  if (!data) return;
  for (const key of flags) $(key).checked = data[key];
  $('mySlug').value = data.mySlug || '';
  $('interval').textContent = 'هر ' + data.interval.join(' تا ') + ' دقیقه، از ساعت ' + data.activeHours.join(' تا ') + ' به وقت سرور';
  $('preferences').showModal();
};
$('prefsForm').onsubmit = e => {
  e.preventDefault();
  if (data.dryRun && !$('dryRun').checked && !confirm('ارسال واقعی پیام و دعوت برای کمپین‌های فعال مجاز شود؟')) return;
  const changes = { mySlug: $('mySlug').value.trim() };
  for (const key of flags) changes[key] = $(key).checked;
  save(changes);
};
$('run').onclick = async () => {
  if (!data.dryRun && !confirm('اجرای واقعی برای تمام پست‌های فعال آغاز شود؟')) return;
  $('run').disabled = true;
  $('status').textContent = 'در حال بررسی کامنت‌ها…';
  try {
    const result = await api('/run', 'POST', { dryRun: data.dryRun, revision: data.revision });
    $('details').replaceChildren(el('p', result.skipped === 'outside_active_hours' ? 'خارج از ساعت فعالیت سرور' :
      number(result.events.length) + ' رویداد'));
    for (const row of result.posts) $('details').append(el('p', row.post + ' · ' + number(row.matches) + ' تطبیق'));
    for (const event of result.events) $('details').append(el('div', event.name + ' · ' + event.action));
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
  preview();
};
for (const id of ['campaigns', 'log']) $(id).onclick = () => {
  $('list').hidden = id === 'log';
  $('history').hidden = id === 'campaigns';
  for (const key of ['campaigns', 'log']) $(key).setAttribute('aria-pressed', String(id === key));
};
refresh();
