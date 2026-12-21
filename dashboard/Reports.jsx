import * as Rules from '../rules.js';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Eye, Heart, MessagesSquare, Users, Reply, RefreshCw, ArrowUpLeft } from 'lucide-react';
import { api, Card, Input, Metrics, Modal, Primary, date, number, problem } from './shared';

const Library = lazy(() => import('./Library'));
import { title, metrics, count } from './post';
const colors = ['#6155dc', '#16b19f', '#f4ac52'];

function Charts({ posts, sum, select }) {
  const [metric, set] = useState('impressions');
  const recent = posts.slice(0, 12);
  const max = Math.max(...recent.map((p) => p[metric]), 1);
  const mix = ['reactions', 'loaded', 'reposts'];
  const total = mix.reduce((n, k) => n + sum(k), 0);
  const first = (100 * sum('reactions')) / (total || 1);
  const second = first + (100 * sum('loaded')) / (total || 1);
  const gradient =
    'conic-gradient(' +
    colors[0] +
    ' ' +
    first +
    '%, ' +
    colors[1] +
    ' ' +
    first +
    '% ' +
    second +
    '%, ' +
    colors[2] +
    ' ' +
    second +
    '%)';
  return (
    <div className="charts grid gap-5 lg:grid-cols-[1.65fr_1fr]">
      <Card>
        <div className="p-5">
          <div className="bar">
            <h2>مقایسه پست‌ها</h2>
            <select aria-label="شاخص نمودار" id="metric" value={metric} onChange={(e) => set(e.target.value)}>
              {Object.entries(metrics).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
          <div className="relative mt-5 flex h-48 items-end justify-around" id="postChart">
            <div className="absolute inset-0 bottom-7 flex flex-col justify-between pointer-events-none">
              {[1, 2, 3, 4, 5].map((i) => (
                <i key={i} className="border-t border-dashed" />
              ))}
            </div>
            {recent.map((p, i) => (
              <button
                key={p.id}
                onClick={() => select(p)}
                title={title(p) + ' · ' + count(p[metric])}
                className="group relative flex flex-1 flex-col items-center justify-end h-full"
                aria-label={title(p) + ' · ' + metrics[metric] + ' ' + count(p[metric])}
              >
                <span
                  className={'text-xs mb-1 max-sm:text-[10px] ' + (recent.length > 8 ? 'max-sm:hidden' : '')}
                >
                  {count(p[metric])}
                </span>
                <span
                  className={
                    'w-3/5 max-w-13 rounded-t-lg group-hover:bg-indigo-500 transition-all ' +
                    (p[metric] === max ? 'bg-linear-to-b from-indigo-400 to-indigo-600' : 'bg-indigo-200')
                  }
                  style={{ height: Math.max(p[metric] ? 3 : 0, (p[metric] * 136) / max) + 'px' }}
                />
                <span className="text-slate-500 text-xs pt-3">{number(i + 1)}</span>
              </button>
            ))}
          </div>
        </div>
      </Card>
      <Card>
        <div className="p-5">
          <div className="bar h-11">
            <h2>ترکیب تعامل‌ها</h2>
            <small>{number(posts.length)} پست</small>
          </div>
          <div className="flex items-center justify-evenly gap-4 h-48 mt-5">
            <div
              className="w-[48%] max-w-44 aspect-square rounded-full p-[4%]"
              style={{ background: total ? gradient : '#eef0fa' }}
            >
              <div className="rounded-full bg-white text-center h-full grid content-center">
                <strong id="interactions" className="text-2xl">
                  {number(total)}
                </strong>
                <small>تعامل</small>
              </div>
            </div>
            <div className="space-y-4">
              {mix.map((k, i) => (
                <div className="flex gap-2 items-center" key={k}>
                  <i className="size-2.5 rounded-full" style={{ background: colors[i] }} />
                  {metrics[k]}
                  <b className="ms-auto ps-1">{number(sum(k))}</b>
                </div>
              ))}
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Discussion({ post, owner, close, campaign, existing }) {
  const [search, query] = useState('');
  const [only, filter] = useState(false);
  const [limit, more] = useState(30);
  const {
    data: comments = [],
    isPending,
    error,
  } = useQuery({
    queryKey: ['comments', owner, post.id, post.synced],
    queryFn: async ({ signal }) => {
      const all = [];
      while (all.length < post.loaded) {
        const batch = await api(
          '/api/comments?post=' + post.id + '&offset=' + all.length,
          'GET',
          undefined,
          signal,
        );
        all.push(...batch);
        if (batch.length < 50) break;
      }
      return all;
    },
  });
  const q = Rules.norm(search);
  const rows = comments.filter((c) => (!only || !c.mine) && Rules.norm(c.name + ' ' + c.body).includes(q));
  return (
    <Modal title="گفت‌وگوهای پست" id="discussion" close={close}>
      <p dir="auto" className="whitespace-pre-line max-h-36 overflow-auto wrap-anywhere">
        {post.text}
      </p>
      <div className="bar my-4">
        <a className="btn" target="_blank" rel="noreferrer" href={post.url}>
          پست اصلی <ArrowUpLeft size={17} />
        </a>
        <Primary id="usePost" onClick={() => campaign(post)}>
          {existing ? 'ویرایش کمپین' : 'ساخت کمپین'}
        </Primary>
      </div>
      <Input
        id="commentSearch"
        type="search"
        aria-label="جست‌وجوی کامنت"
        placeholder="نام یا متن کامنت…"
        onChange={(e) => {
          query(e.target.value);
          more(30);
        }}
      />
      <div className="bar my-4">
        <label className="check">
          <input
            id="excludeMe"
            type="checkbox"
            checked={only}
            onChange={(e) => {
              filter(e.target.checked);
              more(30);
            }}
          />
          فقط مخاطبان
        </label>
        <p>
          {error
            ? problem(error)
            : isPending
              ? 'در حال دریافت…'
              : number(rows.length) + ' نتیجه از ' + number(post.loaded) + ' مورد'}
        </p>
      </div>
      {rows.slice(0, limit).map((c, i) => (
        <div className="commentLine border-t py-4 flex gap-3" key={i}>
          <span className="bg-indigo-50 rounded-full size-10 shrink-0 text-primary grid place-content-center">
            {(c.name || c.slug || '؟')[0]}
          </span>
          <div>
            <b>{c.name || c.slug || 'کاربر لینکدین'}</b> {c.mine && <span className="pill">خودم</span>}
            <p dir="auto" className="whitespace-pre-line wrap-anywhere">
              {c.body}
            </p>
          </div>
        </div>
      ))}
      {limit < rows.length && (
        <button className="btn" onClick={() => more(limit + 30)}>
          نمایش بیشتر
        </button>
      )}
    </Modal>
  );
}

export default function Reports({ data, edit, visible }) {
  const [auto, toggle] = useState(() => localStorage.getItem('autoSync') !== 'off');
  const [post, select] = useState(null);
  const last = useRef(0);
  const owner = data.mySlug;
  const report = useQuery({
    queryKey: ['activity', owner],
    queryFn: () => api('/api/activity'),
    refetchInterval: (q) => (q.state.data?.sync.running ? 2500 : auto && owner ? 60000 : false),
    refetchOnWindowFocus: true,
  });
  const { posts = [], sync = {}, unique = 0 } = report.data || {};
  const { mutate, isPending, error } = useMutation({
    mutationFn: (older) => api('/api/activity/sync', 'POST', { revision: data.revision, older }),
    onSuccess: () => report.refetch(),
  });
  const running = sync.running || isPending;
  const updated = Math.max(0, ...posts.map((p) => p.synced));
  useEffect(() => {
    if (!auto || !owner || running || data.busy || !report.isSuccess || document.hidden) return;
    if (Date.now() - Math.max(updated, last.current, sync.finished || 0) < 900000) return;
    last.current = Date.now();
    mutate(false);
  }, [
    auto,
    owner,
    running,
    data.busy,
    report.isSuccess,
    report.dataUpdatedAt,
    updated,
    sync.finished,
    mutate,
  ]);
  if (!visible) return null;
  const sum = (k) => posts.reduce((n, p) => n + (p[k] || 0), 0);
  const campaign = (p) => {
    select(null);
    edit(data.keys.indexOf(p.id), { source: { url: p.url, title: title(p) } });
  };
  const issue = report.error || error || (sync.error && new Error(sync.error));
  return (
    <section className="space-y-5" id="overview">
      <div className="bar">
        <div>
          <h2 className="text-2xl">عملکرد پست‌ها</h2>
          <p aria-live="polite" id="syncStatus">
            {!owner
              ? 'شناسه پروفایل را در تنظیمات وارد کنید.'
              : running
                ? 'در حال دریافت پست‌ها و کامنت‌ها… ' +
                  number(sync.done || 0) +
                  ' از ' +
                  number(sync.total || 0)
                : updated
                  ? 'آخرین دریافت ' + date(updated)
                  : 'هنوز گزارشی دریافت نشده'}
          </p>
        </div>
        <div className="bar">
          <label className="check text-slate-600">
            <input
              type="checkbox"
              id="autoSync"
              checked={auto}
              onChange={(e) => {
                toggle(e.target.checked);
                localStorage.setItem('autoSync', e.target.checked ? 'on' : 'off');
              }}
            />
            هر ۱۵ دقیقه در تب فعال
          </label>
          <Primary id="syncNow" disabled={!owner || running} onClick={() => mutate(false)}>
            <RefreshCw size={17} className={running ? 'animate-spin' : ''} />
            همگام‌سازی
          </Primary>
        </div>
      </div>
      {issue && (
        <p role="alert" className="error">
          {problem(issue)}
        </p>
      )}
      {!!sync.failed && <p className="error">خواندن {number(sync.failed)} پست کامل نشد.</p>}
      {posts.some((p) => p.partial) && (
        <p className="warn px-3">بعضی کامنت‌ها کامل بارگذاری نشده‌اند. آمار بر اساس موارد دریافتی است.</p>
      )}
      <Metrics
        items={[
          [
            'views',
            'نمایش',
            posts.some((p) => p.impressions != null) ? sum('impressions') : null,
            Eye,
            'text-indigo-600 bg-indigo-50',
          ],
          [
            'reacted',
            'واکنش',
            posts.some((p) => p.reactions != null) ? sum('reactions') : null,
            Heart,
            'bg-rose-50 text-rose-500',
          ],
          [
            'received',
            'نظر مخاطبان',
            sum('loaded') - sum('mine'),
            MessagesSquare,
            'bg-teal-50 text-teal-600',
          ],
          ['authors', 'مخاطب یکتا', unique, Users, 'bg-sky-50 text-sky-600'],
          ['mine', 'نظرهای من', sum('mine'), Reply, 'bg-amber-50 text-amber-600'],
        ]}
      />
      {!!posts.length && <Charts posts={posts} sum={sum} select={select} />}
      <Suspense fallback={<p>در حال دریافت فهرست…</p>}>
        <Library {...{ posts, select, campaign, data, running }} />
      </Suspense>
      <div className="text-center">
        {sync.older && !running && !sync.total && !issue && <p>پست قدیمی‌تری پیدا نشد.</p>}
        <button id="older" className="btn" disabled={running || !owner} onClick={() => mutate(true)}>
          دریافت پست‌های قدیمی‌تر
        </button>
      </div>
      {post && (
        <Discussion
          {...{ post, owner, campaign }}
          existing={data.keys.includes(post.id)}
          close={() => select(null)}
        />
      )}
    </section>
  );
}
