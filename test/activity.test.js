import './fixture.js';
import { test, expect } from 'bun:test';
import { savePost, listComments, report } from '../activity.js';

const campaign = id => ({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:' + id + '/', dm: 'test' });

test('activity refresh preserves partial discussions and replaces complete snapshots per owner', () => {
  const post = { id: '7473339094333464576', total: 52 };
  const items = Array.from({ length: 52 }, (_, i) => ({
    id: String(i), parentId: i === 51 ? '0' : null, name: 'Author', slug: i ? 'reader' : 'me', text: String(i),
  }));
  savePost('me', post, items);
  savePost('me', post, items.slice(0, 4));
  const snapshot = report('me', [campaign(post.id)]);
  expect(snapshot.unique).toBe(1);
  expect(snapshot.posts[0].mine).toBe(1);
  expect(snapshot.posts[0].loaded).toBe(52);
  expect(snapshot.posts[0].partial).toBe(true);
  expect(listComments('me', post.id, 0).length).toBe(50);
  expect(listComments('me', post.id, 50).length).toBe(2);
  savePost('me', post, [{ ...items[51], parentId: null }]);
  expect(listComments('me', post.id, 50)[1]).toMatchObject({ id: '51', parentId: '0' });
  expect(listComments('other', post.id, 0)).toEqual([]);
  savePost('me', { ...post, total: 1 }, items.slice(0, 1));
  expect(report('me', [campaign(post.id)]).unique).toBe(0);
  expect(report('me', [campaign(post.id)]).posts[0].partial).toBe(false);
  expect(listComments('me', post.id, 0).length).toBe(1);
});

test('store only web destinations and keep positions correct around Persian punctuation', () => {
  const post = { id: '7473339094333464577', total: 1, text: 'مثال example.org، تست' };
  const links = [
    { start: 0, end: 3, href: 'javascript:alert(1)' },
    { start: 4, end: 8, href: 'https://linkedin.com/safety/go/?url=data%3Atext%2Fhtml%2Ctest' },
    { start: 9, end: 13, href: 'https://www.linkedin.com/company/acme/' },
  ];
  savePost('links', post, [{ id: 'link', name: 'Author', slug: 'reader', text: 'Bad Test Acme', links }]);
  expect(listComments('links', post.id, 0)[0].links).toEqual([links[2]]);
  expect(report('links', [campaign(post.id)]).posts[0].links).toEqual([{ start: 5, end: 16, href: 'https://example.org/' }]);
});

test('activity and unique audience are scoped to active campaigns, with old snapshots retained', () => {
  const ids = ['7300000000000000001', '7300000000000000002', '7300000000000000003'];
  for (const id of ids) {
    savePost('scope', { id, total: 1 }, [{ id, slug: 'author-' + id, name: 'Author', text: 'test' }]);
  }
  expect(report('scope', [])).toEqual({ posts: [], unique: 0 });
  const result = report('scope', [campaign(ids[0]), { ...campaign(ids[1]), active: false }]);
  expect(result.posts.map(p => p.id)).toEqual([ids[0]]);
  expect(result.unique).toBe(1);
  expect(report('scope', ids.map(campaign)).unique).toBe(3);
});
