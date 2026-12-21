import { CSPProvider } from '@base-ui/react/csp-provider';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query';
import { DirectionProvider } from '@base-ui/react/direction-provider';
import {
  Sun,
  Moon,
  PanelTop,
  ChartNoAxesCombined,
  Settings2,
  LockKeyhole,
  LockKeyholeOpen,
  RefreshCw,
  MessagesSquare,
} from 'lucide-react';
import {
  ConfirmProvider,
  useConfirm,
  Button,
  Select,
  Badge,
  Switch,
  api,
  auth,
  problem,
  flags,
  Modal,
  Primary,
  Input,
  Tabs,
  number,
} from './shared';
import Reports from './Reports';
import './style.css';

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const dark = (localStorage.getItem('theme') || (systemTheme.matches ? 'dark' : 'light')) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  return dark;
}
applyTheme();

function ThemeButton() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const update = () => setDark(applyTheme());
    window.addEventListener('storage', update);
    systemTheme.addEventListener('change', update);
    return () => {
      window.removeEventListener('storage', update);
      systemTheme.removeEventListener('change', update);
    };
  }, []);
  const label = dark ? 'حالت روشن' : 'حالت تاریک';
  return (
    <Button
      id="theme"
      className="icon"
      aria-label={label}
      title={label}
      onClick={() => {
        localStorage.setItem('theme', dark ? 'light' : 'dark');
        setDark(applyTheme());
      }}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </Button>
  );
}

const Studio = lazy(() => import('./Studio'));
const Editor = lazy(() => import('./Editor'));
const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function Settings({ data, save, close, error, pending }) {
  const confirm = useConfirm();
  async function submit(e) {
    e.preventDefault();
    const values = new FormData(e.target);
    if (
      data.dryRun &&
      !values.has('dryRun') &&
      !(await confirm('ارسال واقعی پیام و دعوت برای کمپین‌های فعال مجاز شود؟'))
    )
      return;
    save({
      mySlug: values.get('mySlug').trim(),
      pollSeconds: Number(values.get('poll')),
      gapSeconds: Number(values.get('gap')),
      ...Object.fromEntries(flags.map((k) => [k, values.has(k)])),
    });
  }
  return (
    <Modal title="تنظیمات اجرا" id="preferences" close={close}>
      <form id="prefsForm" onSubmit={submit} className="space-y-4">
        <label>
          شناسه پروفایل لینکدین
          <Input
            name="mySlug"
            id="mySlug"
            dir="ltr"
            defaultValue={data.mySlug}
            placeholder="your-name"
            pattern={'[^/?#\\s]+'}
          />
        </label>
        {flags.map((key, i) => (
          <label className="check" key={key}>
            <Switch id={key} name={key} defaultChecked={data[key]} />
            {
              [
                'اجرای خودکار کمپین‌ها',
                'قفل ارسال واقعی',
                'پاسخ عمومی پیش‌فرض به کامنت‌ها',
                'پذیرش درخواست اتصال کامنت‌گذاران',
              ][i]
            }
          </label>
        ))}
        <p>
          بازه قبلی هر {data.interval.join(' تا ')} دقیقه، ساعت {data.activeHours.join(' تا ')} به وقت سرور
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ['poll', 'فاصله بررسی‌ها', [0, 30, 60, 300, 900, data.pollSeconds]],
            ['gap', 'فاصله بین دو مخاطب', [0, 5, 15, 30, 60, 120]],
          ].map(([key, title, values]) => (
            <label key={key}>
              {title}
              <Select
                id={key}
                label={title}
                name={key}
                defaultValue={data[key + 'Seconds']}
                full
                options={[...new Set(values)].map((n) => [n, n ? number(n) + ' ثانیه' : 'بازه قبلی'])}
              />
            </label>
          ))}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <Primary type="submit" disabled={pending}>
          ذخیره تنظیمات
        </Primary>
      </form>
    </Modal>
  );
}

function Workspace({ data, refresh }) {
  const [view, setView] = useState(data.mySlug ? 'overviewTab' : 'campaignTab');
  const [modal, open] = useState(null);
  const update = useMutation({
    mutationFn: (changes) =>
      api('/api/dashboard', 'PUT', {
        revision: data.revision,
        posts: data.posts,
        mySlug: data.mySlug || '',
        ...Object.fromEntries(flags.map((k) => [k, !!data[k]])),
        ...changes,
      }),
    onSuccess: (next) => {
      client.setQueryData(['dashboard'], next);
      open(null);
    },
  });
  const close = () => {
    open(null);
    update.reset();
  };
  function edit(index = -1, params = {}) {
    update.reset();
    open({ index, ...params });
  }
  const action = {
    data,
    save: update.mutate,
    pending: update.isPending,
    error: update.error && problem(update.error),
    close,
  };
  const Lock = data.dryRun ? LockKeyhole : LockKeyholeOpen;
  return (
    <>
      <header className="bg-white border-b">
        <div className="wrap bar py-4">
          <h1 className="flex items-center gap-3 font-bold text-lg">
            <span className="p-2.5 rounded-2xl bg-linear-to-bl from-indigo-400 to-indigo-700 text-white shadow-md shadow-indigo-200">
              <MessagesSquare />
            </span>
            استودیو لینکدین
          </h1>
          <div className="flex items-center gap-2">
            <Badge className={'pill ' + (!data.dryRun ? 'warn' : '')} id="mode">
              <Lock size={15} />
              {data.dryRun ? 'قفل ارسال روشن' : 'قفل ارسال باز'}
            </Badge>
            <ThemeButton />
            <Button className="icon" aria-label="تازه‌سازی" id="refresh" onClick={refresh}>
              <RefreshCw size={17} />
            </Button>
            <Button
              className="btn rounded-full"
              aria-label="تنظیمات"
              id="settings"
              onClick={() => {
                update.reset();
                open('settings');
              }}
            >
              <Settings2 size={17} />
              <span className="hidden sm:inline">تنظیمات</span>
            </Button>
          </div>
        </div>
      </header>
      <main className="wrap space-y-6 py-6">
        <Tabs
          value={view}
          onChange={setView}
          label="داشبورد"
          tabs={[
            ['overviewTab', 'گزارش و پست‌ها', ChartNoAxesCombined],
            ['campaignTab', 'مدیریت کمپین‌ها', PanelTop],
          ]}
        />
        {!modal && update.error && (
          <p className="error" role="alert">
            {problem(update.error)}
          </p>
        )}
        <Reports data={data} edit={edit} visible={view === 'overviewTab'} />
        <Suspense fallback={<p>در حال بارگذاری…</p>}>
          {view === 'campaignTab' && <Studio {...action} edit={edit} refresh={refresh} />}
        </Suspense>
        <Suspense fallback={<p>در حال بارگذاری…</p>}>
          {modal === 'settings' ? <Settings {...action} /> : modal && <Editor {...action} {...modal} />}
        </Suspense>
      </main>
    </>
  );
}

function App() {
  const [attempted, attempt] = useState(false);
  const { data, error, refetch, isFetching } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api('/api/dashboard'),
  });
  if (error?.message === 'invalid_token')
    return (
      <Modal title="ورود به داشبورد" id="auth">
        <form
          id="login"
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            auth(e.target.token.value);
            attempt(true);
            refetch();
          }}
        >
          <label>
            توکن دسترسی
            <Input type="password" dir="ltr" name="token" id="token" required />
          </label>
          {attempted && !isFetching && <p className="error">{problem(error)}</p>}
          <Primary type="submit" disabled={isFetching}>
            ورود
          </Primary>
        </form>
      </Modal>
    );
  if (error)
    return (
      <div className="wrap py-10">
        {problem(error)}{' '}
        <Button className="btn" onClick={() => refetch()}>
          تلاش مجدد
        </Button>
      </div>
    );
  if (!data) return <p className="text-center p-16">در حال بارگذاری…</p>;
  return <Workspace key={data.mySlug || ''} data={data} refresh={() => client.invalidateQueries()} />;
}

createRoot(document.getElementById('root')).render(
  <QueryClientProvider client={client}>
    <DirectionProvider direction="rtl">
      <CSPProvider disableStyleElements>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </CSPProvider>
    </DirectionProvider>
  </QueryClientProvider>,
);
