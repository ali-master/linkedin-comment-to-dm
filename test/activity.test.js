import './fixture.js';
import { test, expect } from 'bun:test';
import { savePost, listComments, report } from '../activity.js';

test('activity refresh preserves partial discussions and replaces complete snapshots per owner', () => {
  const post = { id: '7473339094333464576', total: 52 };
  const items = Array.from({ length: 52 }, (_, i) => ({
    id: String(i), parentId: i === 51 ? '0' : null, name: 'Author', slug: i ? 'reader' : 'me', text: String(i),
  }));
  savePost('me', post, items);
  savePost('me', post, items.slice(0, 4));
  const snapshot = report('me');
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
  expect(report('me').unique).toBe(0);
  expect(report('me').posts[0].partial).toBe(false);
  expect(listComments('me', post.id, 0).length).toBe(1);
});
