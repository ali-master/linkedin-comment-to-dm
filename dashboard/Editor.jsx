import { HaloSegmented } from './ui/halo-segmented';
import { HaloDropzone } from './ui/halo-dropzone';
import * as Rules from '../rules.js';
import { useState, useRef } from 'react';
import { Plus, ChevronUp, ChevronDown, Trash2 } from 'lucide-react';
import {
  useConfirm,
  Button,
  Select,
  Badge,
  Switch,
  number,
  Modal,
  Primary,
  Input,
  Area,
  reactions,
  upload,
} from './shared';

const keysOf = (value) =>
  value
    .split(/[,،]/)
    .map((s) => s.trim())
    .filter(Boolean);
const asText = (value) => [value].flat().filter(Boolean).join('، ');
const fallback = () => ({ dm: '', reply: '', resourceUrl: '', reaction: '', attachment: null });

function initial(data, index, example, source) {
  const model =
    index >= 0
      ? structuredClone(data.posts[index])
      : {
          ...fallback(),
          active: true,
          mode: 'draft',
          dm: 'سلام {firstName} جان، ممنون از کامنتت 🙏',
          ...source,
        };
  model.rules ||= [];
  if (example) {
    model.title = 'معرفی پروژه';
    model.rules = [
      {
        ...fallback(),
        keyword: ['لینک', 'سورس', 'source'],
        match: 'contains',
        dm: 'سلام {firstName} جان 👋\nاین هم لینک پروژه که خواسته بودی\n{resourceUrl}',
        resourceUrl: 'https://github.com/ali-master/linkedin-comment-to-dm',
        reply: 'فرستادم {firstName} جان',
        reaction: 'like',
      },
      {
        ...fallback(),
        keyword: ['ویدیو', 'آموزش', 'video'],
        match: 'contains',
        dm: 'سلام {firstName}، کدوم بخش آموزش برات جذاب‌تره؟',
        reaction: 'love',
      },
    ];
  }

  return {
    ...model,
    match: asText(model.keyword) ? model.match || 'contains' : 'all',
    keyword: asText(model.keyword),
    rules: model.rules.map((r) => ({ ...r, keyword: asText(r.keyword) })),
  };
}

function normalize(a) {
  return {
    ...a,
    match: a.match === 'all' ? 'contains' : a.match,
    keyword: a.match === 'all' ? [] : keysOf(a.keyword),
    dm: a.dm?.trim(),
    reply: a.reply?.trim(),
    resourceUrl: a.resourceUrl?.trim(),
  };
}

function Match({ id, action, update, gate }) {
  return (
    <div className="grid gap-2">
      <Select
        full
        label={gate ? 'فیلتر ورودی' : 'نوع شرط'}
        id={id}
        value={action.match}
        onChange={(match) => update({ match })}
        options={[
          ...(gate ? [['all', 'همه کامنت‌ها']] : []),
          ['contains', 'شامل بخشی از متن'],
          ['word', 'شامل کلمه کامل'],
          ['exact', 'کل کامنت برابر با'],
        ]}
      />
      {action.match !== 'all' && (
        <Input
          id={gate ? 'keywords' : 'terms'}
          dir="auto"
          aria-label="عبارت‌ها"
          placeholder="لینک، راهنما، فایل"
          value={action.keyword}
          onChange={(e) => update({ keyword: e.target.value })}
        />
      )}
    </div>
  );
}

export default function Editor({ data, index, example, source, save, close, pending, error }) {
  const [model, set] = useState(() => initial(data, index, example, source));
  const [selected, choose] = useState(model.rules.length ? 0 : -1);
  const [sample, sampleText] = useState('لینک رو می‌فرستی؟');
  const [name, sampleName] = useState('سارا');
  const [uploading, busy] = useState(false);
  const [warning, warn] = useState('');
  const dm = useRef(null);
  const { rules } = model;
  const last = selected === -1;
  const action = last ? model : rules[selected];
  const update = (patch) => set((m) => ({ ...m, ...patch }));
  function patch(changes) {
    if (last) return update(changes);
    set((m) => ({ ...m, rules: m.rules.map((r, i) => (i === selected ? { ...r, ...changes } : r)) }));
  }
  const field = (k, a = action, fn = patch) => ({
    value: a[k] || '',
    onChange: (e) => fn({ [k]: e.target.value }),
  });
  const post = { ...normalize(model), rules: rules.map(normalize) };
  const output = Rules.compile(post, { dm: data.defaultDm })({ name: name || 'سارا', text: sample });
  const incomplete =
    post.rules.some((r) => !r.keyword.length) || (model.match !== 'all' && !post.keyword.length);
  function branchName(i) {
    return i < 0
      ? rules.length
        ? 'در غیر این صورت'
        : 'پاسخ پیش‌فرض'
      : (i ? 'وگرنه اگر' : 'اگر') + ' · ' + number(i + 1);
  }
  function changeRule(delta) {
    const next = rules.slice();
    const [item] = next.splice(selected, 1);
    if (delta) next.splice(selected + delta, 0, item);
    update({ rules: next });
    choose(delta ? selected + delta : Math.min(selected, next.length - 1));
  }
  function insert(value) {
    const input = dm.current;
    input.setRangeText(value, input.selectionStart, input.selectionEnd, 'end');
    patch({ dm: input.value });
    input.focus();
  }
  async function attach([file]) {
    if (!file || uploading) return;
    if (!file.size || file.size > 50 * 1024 * 1024)
      return warn('حجم پیوست باید بین یک بایت و ۵۰ مگابایت باشد.');
    busy(true);
    warn('');
    try {
      patch({ attachment: await upload(file) });
    } catch {
      warn('بارگذاری انجام نشد. نوع و اندازه فایل را بررسی کنید.');
    } finally {
      busy(false);
    }
  }
  const confirm = useConfirm();
  async function submit(e) {
    e.preventDefault();
    if (uploading || pending) return;
    if (model.match !== 'all' && !post.keyword.length) return warn('یک کلمه ورودی وارد کنید.');
    for (const i of [...post.rules.keys(), -1]) {
      const a = i < 0 ? post : post.rules[i];
      const fail = (text) => {
        choose(i);
        warn(text);
      };
      if (i !== -1 && !a.keyword.length) return fail('عبارت شرط را وارد کنید.');
      if (a.dm === '') return fail('متن پیام را وارد کنید.');
      if ((a.dm + (a.reply || '')).includes('{resourceUrl}') && !a.resourceUrl)
        return fail('لینک منبع را وارد کنید.');
      if (a.resourceUrl && !/^https?:\/\/\S+$/i.test(a.resourceUrl)) return fail('لینک معتبر وارد کنید.');
      if (a.resourceUrl && a.dm && !a.dm.includes('{resourceUrl}') && !a.dm.includes(a.resourceUrl)) {
        return fail('برای ارسال لینک، دکمه «＋ لینک» را بزنید یا فیلد لینک را خالی کنید.');
      }
    }

    if (
      model.mode === 'auto' &&
      data.posts[index]?.mode !== 'auto' &&
      !(await confirm(
        'در صورت باز بودن قفل ارسال، این پست برای کامنت‌های قبلی و جدید پیام و احتمالاً دعوت می‌فرستد. ادامه می‌دهید؟',
      ))
    )
      return;
    if (
      index >= 0 &&
      data.queued[index] &&
      !(await confirm('ذخیره تغییرات ممکن است صف و پیش‌نویس‌های قبلی این کمپین را بازنشانی کند. ذخیره شود؟'))
    )
      return;
    const posts = data.posts.slice();
    posts[index < 0 ? posts.length : index] = {
      ...post,
      title: (model.title || '').trim(),
      url: model.url.trim(),
      mode: model.mode === 'auto' ? 'auto' : 'draft',
      active: model.active !== false,
    };
    save({ posts });
  }
  return (
    <Modal wide id="editor" title={index < 0 ? 'کمپین جدید' : 'ویرایش کمپین'} close={pending ? null : close}>
      <form id="postForm" onSubmit={submit} className="space-y-5">
        <div className="bar bg-slate-50 p-3 rounded-xl">
          <HaloSegmented
            items={[
              { id: 'draft', value: 'draft', label: 'فقط پیش‌نویس' },
              { id: 'auto', value: 'auto', label: 'ارسال خودکار' },
            ]}
            value={model.mode === 'auto' ? 'auto' : 'draft'}
            onValueChange={(mode) => update({ mode })}
          />
          <p>
            {model.mode !== 'auto'
              ? 'بدون ارسال، دعوت یا واکنش. پیام در صندوق پیش‌نویس می‌ماند.'
              : data.dryRun
                ? 'قفل ارسال روشن است. این کمپین فقط شبیه‌سازی می‌شود.'
                : 'ارسال خودکار روشن است. برای افراد خارج از شبکه ممکن است دعوت ارسال شود.'}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-[1fr_1.7fr_1fr]">
          <label>
            عنوان کمپین
            <Input id="name" maxLength={120} {...field('title', model, update)} />
          </label>
          <label>
            لینک پست لینکدین
            <Input
              type="url"
              required
              id="url"
              dir="ltr"
              placeholder="https://lnkd.in/p/…"
              {...field('url', model, update)}
            />
            <small>لینک مستقیم پست یا لینک کوتاه lnkd.in</small>
          </label>
          <div>
            فیلتر ورودی
            <Match id="match" gate action={model} update={update} />
          </div>
        </div>
        <div className="grid gap-5 lg:grid-cols-[1fr_2.2fr_1.45fr] border-y py-5">
          <fieldset disabled={uploading} className="space-y-3">
            <h2>ترتیب شرط‌ها</h2>
            <div className="flex lg:flex-col gap-2 overflow-auto" id="branches">
              {[...rules.keys(), -1].map((i) => (
                <Button
                  type="button"
                  className="branch"
                  key={i}
                  aria-pressed={i === selected}
                  onClick={() => choose(i)}
                >
                  <span className="text-xs font-bold text-indigo-600">
                    {i < 0 ? 'ELSE' : i ? 'ELSE IF' : 'IF'}
                  </span>
                  <span className="truncate max-w-32">
                    {i < 0 ? branchName(i) : rules[i].keyword || 'شرط تازه'}
                  </span>
                </Button>
              ))}
            </div>
            <Button
              type="button"
              className="btn text-primary"
              id="addRule"
              disabled={rules.length >= 30}
              onClick={() => {
                update({ rules: [...rules, { ...fallback(), match: 'contains', keyword: '' }] });
                choose(rules.length);
              }}
            >
              <Plus size={16} />
              افزودن شرط
            </Button>
          </fieldset>
          <div className="space-y-3">
            <div className="bar">
              <h2>{branchName(selected)}</h2>
              {!last && (
                <fieldset className="flex gap-1" disabled={uploading}>
                  <Button
                    type="button"
                    className="icon"
                    aria-label="انتقال به بالا"
                    disabled={!selected}
                    onClick={() => changeRule(-1)}
                  >
                    <ChevronUp size={16} />
                  </Button>
                  <Button
                    type="button"
                    className="icon"
                    aria-label="انتقال به پایین"
                    disabled={selected === rules.length - 1}
                    onClick={() => changeRule(1)}
                  >
                    <ChevronDown size={16} />
                  </Button>
                  <Button
                    type="button"
                    className="icon text-rose-600"
                    aria-label="حذف شرط"
                    onClick={async () => {
                      if (await confirm('این شرط و پاسخ آن حذف شود؟')) changeRule(0);
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                </fieldset>
              )}
            </div>
            {!last && <Match id="operator" action={action} update={patch} />}
            <label>
              متن دایرکت
              <Area
                ref={dm}
                id="dm"
                dir="auto"
                rows={3}
                maxLength={3000}
                placeholder={action.dm === undefined ? 'قالب عمومی قبلی' : 'متن پیام را بنویسید…'}
                {...field('dm')}
              />
            </label>
            <div className="flex gap-2 flex-wrap">
              {Object.entries({
                firstName: 'نام',
                keyword: 'کلمه',
                comment: 'کامنت',
                resourceUrl: 'لینک',
              }).map(([v, t]) => (
                <Button
                  type="button"
                  key={v}
                  className="btn text-xs py-1"
                  onClick={() => insert('{' + v + '}')}
                >
                  ＋ {t}
                </Button>
              ))}
            </div>
            <label>
              لینک منبع
              <Input id="resource" type="url" dir="ltr" placeholder="https://…" {...field('resourceUrl')} />
            </label>
            <div className="space-y-2">
              <HaloDropzone
                key={selected}
                id="file"
                className="overflow-clip rounded-2xl"
                disabled={uploading}
                accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,application/pdf"
                onFiles={attach}
                emptyLabel={uploading ? 'در حال بارگذاری…' : 'انتخاب فایل یا کشیدن به اینجا'}
                successLabel="فایل انتخاب شد"
                formatHint="عکس، ویدیو یا PDF تا ۵۰ مگابایت"
                showSuccessThumbnails={false}
                successResetMs={900}
              />
              {action.attachment && <p className="wrap-anywhere">{action.attachment.name}</p>}
              {action.attachment && (
                <Button
                  type="button"
                  id="clearFile"
                  className="text-rose-600"
                  disabled={uploading}
                  onClick={() => patch({ attachment: null })}
                >
                  حذف
                </Button>
              )}
            </div>
            <label>
              پاسخ عمومی به همان کامنت
              <Input id="reply" maxLength={1250} dir="auto" placeholder="اختیاری" {...field('reply')} />
            </label>
            <div id="reactions" className="flex gap-1 flex-wrap">
              {Object.entries(reactions).map(([id, [icon, label]]) => (
                <Button
                  type="button"
                  className="icon"
                  key={id}
                  title={label}
                  aria-label={label}
                  aria-pressed={id === (action.reaction || '')}
                  data-id={id}
                  onClick={() => patch({ reaction: id })}
                >
                  {icon}
                </Button>
              ))}
            </div>
          </div>
          <aside className="space-y-3 bg-slate-50 p-4 rounded-2xl">
            <h2>آزمایش زنده</h2>
            <label>
              نام نمونه
              <Input id="sampleName" dir="auto" value={name} onChange={(e) => sampleName(e.target.value)} />
            </label>
            <label>
              یک کامنت امتحان کن
              <Input id="sample" dir="auto" value={sample} onChange={(e) => sampleText(e.target.value)} />
            </label>
            <Badge>
              {incomplete
                ? 'عبارت شرط را کامل کنید'
                : output
                  ? '✓ ' + branchName(output.branch)
                  : 'کامنت از فیلتر عبور نکرد'}
            </Badge>
            {output && !incomplete && (
              <div className="space-y-3">
                <div className="p-3 bg-white rounded-xl wrap-anywhere">
                  <b>{name}</b>
                  <p>{sample}</p>
                </div>
                <div className="msg" id="preview">
                  {output.text || 'متن پیام را وارد کنید.'}
                </div>
                {output.attachment && <p>📎 {output.attachment.name}</p>}
                <p className="wrap-anywhere">
                  {output.reaction && reactions[output.reaction]?.[0]} {output.reply}
                </p>
              </div>
            )}
          </aside>
        </div>
        {(warning || error) && (
          <p className="error" role="alert">
            {warning || error}
          </p>
        )}
        <div className="bar">
          <label className="check">
            <Switch
              id="active"
              checked={model.active !== false}
              onCheckedChange={(active) => update({ active })}
            />
            کمپین فعال
          </label>
          {index >= 0 && (
            <Button
              type="button"
              className="text-rose-600"
              disabled={pending || uploading}
              onClick={async () => {
                if (await confirm('کمپین و پیش‌نویس‌های آن حذف شوند؟ تاریخچه ارسال باقی می‌ماند.'))
                  save({ posts: data.posts.filter((_, i) => i !== index) });
              }}
            >
              حذف کمپین
            </Button>
          )}
          <Primary id="savePost" type="submit" disabled={pending || uploading}>
            ذخیره کمپین
          </Primary>
        </div>
      </form>
    </Modal>
  );
}
