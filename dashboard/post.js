import { number } from './shared';
export const title = (p) => p.text.replace(/\s+/g, ' ').trim().slice(0, 68) || 'پست ' + p.id;
export const metrics = {
  impressions: 'نمایش',
  reactions: 'واکنش',
  loaded: 'کامنت و پاسخ',
  reposts: 'بازنشر',
};
export const count = (n) => (n == null ? '—' : number(n));
