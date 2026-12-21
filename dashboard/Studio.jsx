import { useState } from 'react';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { Send, Users, UserPlus, FilePenLine, Layers, Plus, Play, Copy } from 'lucide-react';
import { api, Card, Empty, Metrics, Modal, Primary, Tabs, number, date, problem, reactions } from './shared';
import { AnalyticsLineChart } from './ui/analytics-chart';

const statuses = { dm_envoye: 'دایرکت ارسال شد', invite: 'دعوت ارسال شد', deja_recu: 'قبلاً دریافت شده' };
const label = (data, i) => data.posts[i].title || 'پست ' + data.keys[i];

function History({ data }) {
  const [post, filter] = useState('');
  const [range, period] = useState(30);
  const [status, choose] = useState('dm_envoye');
  const rows = data.history.filter((r) => !post || post === r.post);
  const daily = new Map();
  for (const row of rows) {
    if (row.statut !== status) continue;
    const key = new Date(row.date).toDateString();
    daily.set(key, (daily.get(key) || 0) + 1);
  }
  const today = new Date();
  const series = Array.from({ length: range }, (_, i) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1 - range + i);
    const date = [day.getFullYear(), day.getMonth() + 1, day.getDate()]
      .map((n) => String(n).padStart(2, '0'))
      .join('-');
    return {
      date,
      label: status === 'dm_envoye' ? 'دایرکت' : 'دعوت',
      value: daily.get(day.toDateString()) || 0,
    };
  });
  const total = series.reduce((n, p) => p.value + n, 0);
  return (
    <section id="history">
      <div className="p-5">
        <div className="bar">
          <h2>روند ارسال روزانه</h2>
          <div className="bar">
            <select aria-label="فیلتر پست" id="filter" onChange={(e) => filter(e.target.value)}>
              <option value="">همه پست‌ها</option>
              {data.keys.map((key, i) => (
                <option key={key} value={key}>
                  {label(data, i)}
                </option>
              ))}
            </select>
            <select aria-label="نوع ارسال" id="statusFilter" onChange={(e) => choose(e.target.value)}>
              <option value="dm_envoye">دایرکت</option>
              <option value="invite">دعوت</option>
            </select>
            <select
              aria-label="بازه نمودار"
              id="range"
              value={range}
              onChange={(e) => period(+e.target.value)}
            >
              {[7, 30, 90].map((n) => (
                <option key={n} value={n}>
                  {number(n)} روز اخیر
                </option>
              ))}
            </select>
          </div>
        </div>
        <p className="mt-4">
          <b id="trendTotal" className="text-xl text-primary">
            {number(total)}
          </b>{' '}
          {statuses[status]} در {number(range)} روز گذشته
        </p>
        {total > 0 ? (
          <div dir="ltr">
            <AnalyticsLineChart
              className="mx-auto"
              gradientStops={[
                { offset: '0%', color: '#6456de' },
                { offset: '100%', color: '#0bb29c' },
              ]}
              dotColors={['#6456de', '#0bb29c']}
              height={210}
              data={series}
              valueLabel="ارسال"
              pinnedIndices={[]}
            />
            <div className="bar text-slate-500">
              {[0, Math.floor(range / 2), range - 1].map((i) => (
                <span key={i}>{new Date(series[i].date + 'T00:00:00').toLocaleDateString('fa-IR')}</span>
              ))}
            </div>
          </div>
        ) : (
          <Empty>در این بازه ارسالی ثبت نشده است.</Empty>
        )}
        <h2 className="mt-4">تاریخچه کامل پست‌های انتخاب‌شده</h2>
      </div>
      {rows.map((r, i) => (
        <div className="row border-t" key={i}>
          <div className="basis-full sm:flex-1 wrap-anywhere">
            <b>
              {r.nom} · {data.posts[data.keys.indexOf(r.post)]?.title || r.post}
            </b>
            <p>{r.commentaire}</p>
            {r.message && <div className="msg">{r.message}</div>}
          </div>
          <span className="pill">{statuses[r.statut] || r.statut}</span>
          <small>{date(r.date)}</small>
        </div>
      ))}
    </section>
  );
}

function Inbox({ data, post, choose }) {
  const [notice, set] = useState('');
  const drafts = useInfiniteQuery({
    queryKey: ['drafts', data.revision, post],
    enabled: post >= 0,
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      api(
        '/api/drafts?post=' + post + '&rev=' + data.revision + '&before=' + pageParam,
        'GET',
        undefined,
        signal,
      ),
    getNextPageParam: (last, pages) =>
      last.items.length && pages.reduce((n, p) => n + p.items.length, 0) < last.count
        ? last.items.at(-1).id
        : undefined,
  });
  const compose = useMutation({
    mutationFn: (id) => api('/api/compose', 'POST', { id, revision: data.revision }),
    onSuccess: () => set('در چت درج شد. چیزی ارسال نشد.'),
    onError: (e) => set(problem(e)),
  });
  const rows = drafts.data?.pages.flatMap((p) => p.items) || [];
  return (
    <section id="inbox">
      <div className="bar p-5">
        <select
          aria-label="پست پیش‌نویس"
          id="draftPost"
          value={post}
          onChange={(e) => {
            choose(+e.target.value);
            set('');
          }}
        >
          {data.posts.map(
            (p, i) =>
              p.mode !== 'auto' && (
                <option value={i} key={i}>
                  {label(data, i)} · {number(data.queued[i])}
                </option>
              ),
          )}
        </select>
        <p role="status">{notice}</p>
      </div>
      <div id="draftRows">
        {drafts.error ? (
          <p className="error">{problem(drafts.error)}</p>
        ) : (
          !rows.length && <Empty>{drafts.isFetching ? 'در حال دریافت…' : 'پیش‌نویسی ندارید'}</Empty>
        )}
        {rows.map(({ id, name, text, output: o }) => (
          <div key={id} className="row">
            <div className="basis-full md:flex-1">
              <b>{name}</b>
              <p>{text}</p>
              <div className="msg">{o.text}</div>
              {o.attachment && <small>📎 {o.attachment.name}</small>}
              <p>
                {o.reaction && reactions[o.reaction]?.[0]} {o.reply}
              </p>
            </div>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(o.text);
                  set('کپی شد.');
                } catch {
                  set('اجازه کپی داده نشد.');
                }
              }}
            >
              <Copy size={16} />
              کپی متن
            </button>
            {!data.headless && (
              <Primary disabled={compose.isPending} onClick={() => compose.mutate(id)}>
                درج در چت بدون ارسال
              </Primary>
            )}
          </div>
        ))}
      </div>
      {drafts.hasNextPage && (
        <button className="btn m-3" disabled={drafts.isFetching} onClick={() => drafts.fetchNextPage()}>
          نمایش بیشتر
        </button>
      )}
    </section>
  );
}

export default function Studio({ data, edit, save, pending, refresh }) {
  const [view, change] = useState('campaigns');
  const [post, choose] = useState(-1);
  const [result, set] = useState(null);
  const run = useMutation({
    mutationFn: () => api('/run', 'POST', { dryRun: data.dryRun, revision: data.revision }),
    onSuccess: set,
    onSettled: refresh,
  });
  const active = data.posts.filter((p) => p.active !== false);
  const live = !data.dryRun && active.some((p) => p.mode === 'auto');
  const sent = data.history.filter((r) => r.statut === 'dm_envoye');
  const invites = data.history.filter((r) => r.statut === 'invite');
  const ready = data.posts.reduce((n, p, i) => n + (p.mode === 'auto' ? 0 : data.queued[i]), 0);
  const draftPost =
    post >= 0 && data.posts[post] && data.posts[post].mode !== 'auto'
      ? post
      : data.posts.findIndex((p) => p.mode !== 'auto');
  return (
    <section className="space-y-5">
      <div className="bar">
        <div>
          <h2 className="text-2xl">کمپین‌ها</h2>
          <p>
            {data.busy || run.isPending
              ? 'در حال بررسی کامنت‌ها…'
              : data.nextRun
                ? 'بررسی بعدی در ' + date(data.nextRun)
                : data.autoRun
                  ? 'در انتظار کمپین فعال'
                  : 'اجرای خودکار خاموش است'}
            {data.lastRun &&
              ' · آخرین اجرا ' +
                date(data.lastRun.at) +
                (!data.lastRun.ok ? ' (خطا)' : data.lastRun.skipped ? ' (بدون اجرا)' : '')}
          </p>
        </div>
        <div className="bar">
          <button
            className="btn"
            id="run"
            disabled={!active.length || run.isPending || data.busy}
            onClick={() => {
              if (!live || confirm('اجرای واقعی برای تمام پست‌های فعال آغاز شود؟')) run.mutate();
            }}
          >
            <Play size={16} />
            {live ? 'اجرای واقعی' : 'بررسی کامنت‌ها'}
          </button>
          <Primary id="add" onClick={() => edit()}>
            <Plus size={18} />
            کمپین جدید
          </Primary>
        </div>
      </div>
      {run.error && <p className="error">{problem(run.error)}</p>}
      <Metrics
        items={[
          ['count', 'کمپین فعال', active.length, Layers, 'bg-indigo-50 text-indigo-600'],
          ['ready', 'پیش‌نویس', ready, FilePenLine, 'bg-amber-50 text-amber-600'],
          ['sent', 'دایرکت', sent.length, Send, 'bg-sky-50 text-sky-600'],
          ['invites', 'دعوت', invites.length, UserPlus, 'bg-rose-50 text-rose-600'],
          ['people', 'گیرنده یکتا', new Set(sent.map((r) => r.slug)).size, Users, 'bg-teal-50 text-teal-600'],
        ]}
      />
      <Tabs
        label="مدیریت"
        value={view}
        onChange={change}
        tabs={[
          ['campaigns', 'کمپین‌ها'],
          ['drafts', 'پیش‌نویس‌ها'],
          ['log', 'تاریخچه'],
        ]}
      />
      <Card>
        {view === 'log' ? (
          <History data={data} />
        ) : view === 'drafts' ? (
          <Inbox {...{ data, choose }} post={draftPost} />
        ) : (
          <div id="list">
            {data.posts.map((p, i) => {
              const auto = p.mode === 'auto';
              const key = data.keys[i];
              const active = p.active !== false;
              return (
                <div key={key} className="row">
                  <div className="basis-full md:flex-1">
                    <a
                      className="text-base font-bold hover:text-primary"
                      href={p.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {label(data, i)}
                    </a>
                    <div className="flex gap-2 flex-wrap mt-2">
                      <span className={'pill ' + (auto ? 'warn' : '')}>
                        {auto ? 'ارسال خودکار' : 'فقط پیش‌نویس'}
                      </span>
                      <span>{[p.keyword].flat().filter(Boolean).join('، ') || 'همه کامنت‌ها'}</span>
                      {!!p.rules?.length && <small>{number(p.rules.length)} شرط</small>}
                    </div>
                  </div>
                  <small>
                    {number(sent.filter((r) => r.post === key).length)} دایرکت ·{' '}
                    {number(invites.filter((r) => r.post === key).length)} دعوت
                  </small>
                  {auto ? (
                    <small>{number(data.queued[i])} در صف</small>
                  ) : (
                    <button
                      className="btn"
                      onClick={() => {
                        choose(i);
                        change('drafts');
                      }}
                    >
                      {number(data.queued[i])} پیش‌نویس
                    </button>
                  )}
                  <button
                    disabled={pending}
                    className={'pill ' + (!active ? 'off' : '')}
                    title={active ? 'توقف کمپین' : 'فعال کردن کمپین'}
                    onClick={() =>
                      save({ posts: data.posts.map((v, j) => (i === j ? { ...v, active: !active } : v)) })
                    }
                  >
                    {active ? 'فعال' : 'متوقف'}
                  </button>
                  <button className="btn" onClick={() => edit(i)}>
                    ویرایش
                  </button>
                </div>
              );
            })}
            {!data.posts.length && (
              <div className="empty welcome grid gap-6 md:grid-cols-2 items-center p-8">
                <div className="space-y-3">
                  <h2>اولین کمپین را بسازید</h2>
                  <p>پست را از بخش گزارش انتخاب کنید یا با یک نمونه شروع کنید.</p>
                  <Primary onClick={() => edit(-1, { example: true })}>امتحان نمونه دوشرطی</Primary>
                </div>
                <div className="space-y-3 p-5 bg-slate-50 rounded-2xl">
                  <p>لینک رو می‌فرستی؟</p>
                  <span className="pill">اگر شامل «لینک» بود</span>
                  <div className="msg">سلام سارا جان 👋</div>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
      {result && (
        <Modal id="report" title="نتیجه بررسی" close={() => set(null)}>
          <p>
            {result.skipped === 'outside_active_hours'
              ? 'خارج از ساعت فعالیت سرور'
              : number(result.events.length) + ' رویداد'}
          </p>
          {result.posts.map((p) => (
            <p key={p.post}>
              {p.post} · {number(p.matches)} تطبیق · {number(p.drafts || 0)} پیش‌نویس تازه
            </p>
          ))}
          {result.events.map((e, i) => (
            <div key={i}>
              {e.name} · {e.action} {e.action === 'would_dm' && e.detail}
            </div>
          ))}
        </Modal>
      )}
    </section>
  );
}
