import * as Rules from '../rules.js';
import {
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  getPaginationRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { Search, MessageSquare, Plus } from 'lucide-react';
import { Card, Empty, Input, number } from './shared';
import { title, metrics, count } from './post';
const columns = [
  { accessorKey: 'text', filterFn: (row, id, q) => Rules.norm(row.getValue(id)).includes(Rules.norm(q)) },
  ...Object.keys(metrics).map((accessorKey) => ({ accessorKey })),
];
export default function Library({ posts, select, campaign, data, running }) {
  const table = useReactTable({
    data: posts,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize: 12, pageIndex: 0 } },
  });
  return (
    <Card>
      <div className="bar p-5">
        <h2>
          پست‌های من{' '}
          <span className="text-primary text-sm bg-indigo-50 rounded-full px-3">{number(posts.length)}</span>
        </h2>
        <div className="grid gap-3 sm:grid-cols-[220px_auto] max-w-full">
          <Input
            leadingSlot={<Search size={16} />}
            id="postSearch"
            type="search"
            aria-label="جست‌وجوی پست"
            placeholder="جست‌وجو در پست‌ها…"
            onChange={(e) => table.getColumn('text').setFilterValue(e.target.value)}
          />
          <select
            aria-label="مرتب‌سازی"
            onChange={(e) => table.setSorting(e.target.value ? [{ id: e.target.value, desc: true }] : [])}
          >
            <option value="">جدیدترین</option>
            {Object.entries(metrics).map(([k, v]) => (
              <option key={k} value={k}>
                بیشترین {v}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div id="postRows">
        {table.getRowModel().rows.map(({ original: p, index }) => (
          <div className="postLine bar p-4 sm:px-6 border-t" key={p.id}>
            <span className="hidden sm:grid place-content-center size-9 rounded-xl text-indigo-600 bg-indigo-50">
              {number(index + 1)}
            </span>
            <div className="w-full sm:flex-1">
              <button
                dir="auto"
                className="postLabel text-start truncate max-w-full hover:text-primary"
                onClick={() => select(p)}
              >
                {title(p)}
              </button>
              <p className="text-xs">
                {count(p.impressions)} نمایش　·　{count(p.reactions)} واکنش　·　{count(p.reposts)} بازنشر
              </p>
            </div>
            <button className="openComments btn bg-muted border-transparent" onClick={() => select(p)}>
              <MessageSquare size={16} />
              {number(p.loaded)} {p.partial && (p.total == null ? '(ناقص)' : 'از ' + number(p.total))} کامنت
            </button>
            <button className="btn text-primary" onClick={() => campaign(p)}>
              {data.keys.includes(p.id) ? (
                'ویرایش کمپین'
              ) : (
                <>
                  <Plus size={16} />
                  کمپین
                </>
              )}
            </button>
          </div>
        ))}
        {!table.getRowModel().rows.length && (
          <Empty>{running ? 'در حال دریافت پست‌ها…' : 'پستی برای نمایش نیست'}</Empty>
        )}
        {table.getPageCount() > 1 && (
          <div className="bar p-4">
            <button
              className="btn"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              قبلی
            </button>
            {number(table.getState().pagination.pageIndex + 1)} از {number(table.getPageCount())}
            <button className="btn" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
              بعدی
            </button>
          </div>
        )}
      </div>
    </Card>
  );
}
