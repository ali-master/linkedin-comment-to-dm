import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { HaloButton } from './ui/halo-button';
import {
  HaloSelect,
  HaloSelectTrigger,
  HaloSelectItem,
  HaloSelectValue,
  HaloSelectContent,
  HaloSelectTrailingIndicator,
} from './ui/halo-select';
import { HaloSwitch } from './ui/halo-switch';
import { HaloBadge } from './ui/halo-badge';
import { HaloCard } from './ui/halo-card';
import { HaloInput, HaloTextarea } from './ui/halo-input';
import { HaloTabs, HaloTabsList, HaloTabsTrigger, HaloTabsIndicator } from './ui/halo-tabs';

export { HaloInput as Input, HaloTextarea as Area };
export const number = (n) => n.toLocaleString('fa-IR');
export const date = (value) =>
  new Date(value).toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' });
export const flags = ['autoRun', 'dryRun', 'replyToComments', 'acceptIncomingInvites'];
export const reactions = {
  '': ['ـ', 'بدون واکنش'],
  like: ['👍', 'پسندیدن'],
  celebrate: ['👏', 'تبریک'],
  support: ['🫶', 'حمایت'],
  love: ['❤️', 'علاقه'],
  insightful: ['💡', 'آموزنده'],
  funny: ['😄', 'بامزه'],
};
let token = '';
export function auth(value) {
  token = value;
}
const errors = {
  invalid_token: 'توکن معتبر نیست.',
  invalid_post_url: 'لینک پست لینکدین یا لینک کوتاه lnkd.in را وارد کنید.',
  unresolved_post_url: 'لینک اصلی پست پیدا نشد. پست را از «گزارش و پست‌ها» انتخاب کنید یا لینک مستقیم آن را وارد کنید.',
  duplicate_post: 'این پست کمپین دارد. از بخش «مدیریت کمپین‌ها» همان کمپین را ویرایش کنید.',
  invalid_posts: 'متن پیام، شرط‌ها، فایل و لینک منبع کمپین را بررسی کنید.',
  invalid_settings: 'برای اجرای واقعی شناسه پروفایل خود را وارد کنید.',
  stale_config: 'تنظیمات تغییر کرده است. صفحه را به‌روزرسانی کنید.',
  already_running: 'اجرای قبلی هنوز تمام نشده است.',
  session_expired: 'ابتدا با bun run login وارد لینکدین شوید.',
  server_error: 'اجرا ناموفق بود. گزارش سرور را بررسی کنید.',
};

const composeErrors = {
  existing_draft: 'پیش‌نویس قبلی دست‌نخورده باقی ماند.',
  not_connected: 'اتصال درجه‌یک تأیید نشد.',
  already_received: 'این پیام از قبل در چت وجود دارد.',
  attachment_unavailable: 'این چت از نوع فایل انتخابی پشتیبانی نمی‌کند.',
};
const errorText = {
  missing_slug: 'شناسه پروفایل را در تنظیمات اجرا وارد کنید.',
  session_expired: 'نشست لینکدین منقضی شده. دوباره وارد شوید.',
  wrong_profile: 'شناسه پروفایل با حساب بازشده هم‌خوانی ندارد.',
  no_posts: 'پستی با آمار قابل دسترسی یافت نشد. شناسه و ورود به حساب را بررسی کنید.',
  already_running: 'اجرای کمپین در جریان است. کمی بعد دوباره امتحان کنید.',
  sync_failed: 'خواندن لینکدین کامل نشد. نشست مرورگر را بررسی کنید.',
};
export const problem = (e) =>
  errors[e.message] ||
  composeErrors[e.message] ||
  errorText[e.message] ||
  'عملیات کامل نشد. اتصال و تنظیمات را بررسی کنید.';
export async function api(url, method = 'GET', body, signal) {
  const res = await fetch(url, {
    method,
    signal,
    headers: { 'x-bot-token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

export async function upload(file) {
  const res = await fetch('/api/media', {
    method: 'POST',
    headers: { 'x-bot-token': token, 'x-file-name': encodeURIComponent(file.name) },
    body: file,
  });
  if (!res.ok) throw new Error('upload');
  return res.json();
}

const DialogHost = createContext(undefined);
const ConfirmContext = createContext(null);
export const useConfirm = () => useContext(ConfirmContext);

export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(null);
  function confirm(message) {
    return new Promise((resolve) => setRequest({ message, resolve }));
  }
  function finish(ok) {
    request.resolve(ok);
    setRequest(null);
  }
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <Modal id="confirm" title="تأیید تغییر" close={() => finish(false)}>
          <p className="text-foreground">{request.message}</p>
          <div className="bar mt-6">
            <Button className="btn" onClick={() => finish(false)}>
              انصراف
            </Button>
            <Primary onClick={() => finish(true)}>تأیید و ادامه</Primary>
          </div>
        </Modal>
      )}
    </ConfirmContext.Provider>
  );
}

export function Select({ id, label, options, value, defaultValue, onChange, name, full = false }) {
  const host = useContext(DialogHost);
  const items = options.map(([key, text]) => ({ value: String(key), label: text }));
  return (
    <HaloSelect
      name={name}
      items={items}
      disabled={!items.length}
      className={full ? 'w-full' : 'max-w-full'}
      placeholder="موردی موجود نیست"
      value={value === undefined ? undefined : String(value)}
      defaultValue={defaultValue === undefined ? undefined : String(defaultValue)}
      onValueChange={(next) => {
        if (next != null) onChange?.(next);
      }}
    >
      <HaloSelectTrigger id={id} aria-label={label} className={full ? 'w-full max-w-full' : 'w-full'}>
        <HaloSelectValue>
          {(key) => items.find((item) => item.value === key)?.label || 'موردی موجود نیست'}
        </HaloSelectValue>
        <HaloSelectTrailingIndicator />
      </HaloSelectTrigger>
      <HaloSelectContent container={host} dir="rtl">
        {items.map((item, index) => (
          <HaloSelectItem
            key={item.value}
            data-value={item.value}
            value={item.value}
            label={item.label}
            index={index}
          >
            {item.label}
          </HaloSelectItem>
        ))}
      </HaloSelectContent>
    </HaloSelect>
  );
}

export const Button = (props) => <HaloButton compact type="button" staggerLabel={false} {...props} />;
export const Badge = (props) => <HaloBadge layout={false} interactive={false} {...props} />;
export const Switch = (props) => <HaloSwitch size="sm" data-control={props.id} {...props} />;
export const Primary = (props) => (
  <HaloButton type="button" className="primary" staggerLabel={false} {...props} />
);
export const Card = (props) => <HaloCard padding="none" interactive={false} translucent={false} {...props} />;
export const Empty = ({ children }) => (
  <div className="empty p-10 text-center text-slate-500">{children}</div>
);

export function Tabs({ tabs, value, onChange, label }) {
  return (
    <HaloTabs value={value} onValueChange={onChange}>
      <HaloTabsList variant="pill" aria-label={label}>
        {tabs.map(([id, text, Icon]) => (
          <HaloTabsTrigger key={id} id={id} value={id}>
            {Icon && <Icon size={17} />}
            {text}
          </HaloTabsTrigger>
        ))}
        <HaloTabsIndicator variant="pill" />
      </HaloTabsList>
    </HaloTabs>
  );
}

export function Modal({ id, title, close, children, wide = false }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      id={id}
      ref={ref}
      aria-label={title}
      className={wide ? 'w-6xl' : 'w-2xl'}
      onCancel={(e) => {
        e.preventDefault();
        close?.();
      }}
    >
      <DialogHost.Provider value={ref}>
        <Card>
          <div className="p-4 sm:p-6">
            <div className="bar border-b pb-3 mb-5">
              <h2>{title}</h2>
              {close && (
                <Button className="close icon" onClick={close} aria-label="بستن">
                  <X size={18} />
                </Button>
              )}
            </div>
            {children}
          </div>
        </Card>
      </DialogHost.Provider>
    </dialog>
  );
}

export function Metrics({ items }) {
  return (
    <div id="totals" className="grid gap-3 grid-cols-2 md:grid-cols-5">
      {items.map(([id, label, n, Icon, color]) => (
        <Card key={id} className="last:max-md:col-span-2">
          <div className="p-4 space-y-3">
            <div className="flex items-center gap-2 text-slate-600">
              <span className={'p-2 rounded-xl ' + color}>
                <Icon size={18} />
              </span>
              {label}
            </div>
            <strong id={id} className="block text-3xl font-semibold">
              {n == null ? '—' : number(n)}
            </strong>
          </div>
        </Card>
      ))}
    </div>
  );
}

// Offsets are measured in the original UTF-16 string, before any visual truncation.
export function RichText({ text, links = [] }) {
  const parts = [];
  let cursor = 0;
  for (const { start, end, href } of links) {
    if (start < cursor || end <= start || end > text.length || !/^https?:\/\//i.test(href)) continue;
    parts.push(text.slice(cursor, start));
    parts.push(
      <a
        key={start}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        dir="auto"
        className="relative text-indigo-700 dark:text-indigo-300 underline underline-offset-4 decoration-current/40 hover:decoration-current [unicode-bidi:isolate]"
      >
        {text.slice(start, end)}
      </a>,
    );
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts;
}
