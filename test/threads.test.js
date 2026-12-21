import { test, expect } from 'bun:test';
import { threads } from '../dashboard/threads.js';

const comments = [
  { id: 'child', parentId: 'reply', body: 'راهنماي نصب' },
  { id: 'root', body: 'Post' },
  { id: 'reply', parentId: 'root', mine: true, body: 'Notes' },
  { id: 'orphan', parentId: 'missing', body: 'Question' },
];

test('search preserves context when a reply arrives before its parent', () => {
  const { roots, count } = threads(comments, 'راهنمای', false, 1);
  expect(count).toBe(1);
  expect(roots).toHaveLength(1);
  expect(roots[0].children[0].children[0].id).toBe('child');
  expect(roots[0].match).toBe(false);
});

test('hidden authors keep public descendants on the branch and orphans remain readable', () => {
  const { roots, count } = threads(comments, '', true, 2);
  expect(count).toBe(3);
  expect(roots.map((c) => c.id)).toEqual(['root']);
  expect(roots[0].children[0].id).toBe('child');
  expect(threads(comments, '', true, 3).roots[1].id).toBe('orphan');
});

test('invalid circular references do not lose comments or recurse forever', () => {
  const pair = [
    { id: 'a', parentId: 'b' },
    { id: 'b', parentId: 'a' },
  ];
  expect(threads(pair, '', false, 30).count).toBe(2);
});
