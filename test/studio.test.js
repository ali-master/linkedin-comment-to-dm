import './fixture.js';
import { test, expect } from 'bun:test';
import * as queue from '../queue.js';
import { compile, validPosts } from '../campaigns.js';
import { loadConfig, loadState } from '../storage.js';

const post = {
  url: 'https://www.linkedin.com/posts/demo', dm: 'else {fullName}',
  rules: [
    { keyword: ['لینک', 'source'], match: 'word', dm: '{firstName}: {keyword} {resourceUrl}',
      resourceUrl: 'https://example.org/a', reply: 'سلام {firstName}', reaction: 'like' },
    { keyword: ['ویدیو'], match: 'contains', dm: 'video {comment}' },
  ],
};

test('conditions use first match, branch-specific settings and an independent fallback', () => {
  const match = compile(post);
  const c = { name: 'Ali A', text: 'ویدیو و لينك' };
  const output = match(c);
  expect(output.branch).toBe(0);
  expect(output.text).toBe('Ali: لینک https://example.org/a');
  expect(output.reply).toBe('سلام Ali');
  expect(output.reaction).toBe('like');
  expect(match({ ...c, text: 'ویدیوی من' }).text).toBe('video ویدیوی من');
  const other = match({ ...c, text: 'sources' });
  expect(other.text).toBe('else Ali A');
  expect(other.reaction).toBe('');
  expect(compile({ ...post, keyword: 'foo' })(c)).toBe(null);
  expect(compile({ ...post, rules: post.rules.slice().reverse() })(c).text).toBe('video ویدیو و لينك');
});

test('reject invalid modes, empty conditions, unknown actions and file paths', () => {
  expect(validPosts([post])).toBeTruthy();
  for (const edit of [{ mode: 'send' }, { rules: [{ keyword: [], dm: 'bad' }] }, { reaction: 'spam' },
    { attachment: { id: '../../config.json', name: 'file' } }, { rules: [{ keyword: 'ok', dm: '{resourceUrl}' }] }]) {
    expect(validPosts([{ ...post, ...edit }])).toBe(false);
  }
});

test('repeat scans, drafts, pagination, stale jobs and delivery batches', async () => {
  const cfg = { ...(await loadConfig()), mySlug: 'me', maxProfileVisitsPerRun: 3 };
  const state = (await loadState());
  const comments = Array.from({ length: 60 }, (_, i) => ({ slug: 's' + i, name: 'Test', text: 'لینک' }));
  comments.push(comments[0], { ...comments[0], slug: 'me' });
  expect(queue.ingest(post, comments, cfg, state, true).added).toBe(60);
  expect(queue.ingest(post, comments, cfg, state, true).added).toBe(0);
  const first = queue.list(post);
  expect(first.items.length).toBe(50);
  expect(queue.list(post, first.items.at(-1).id).items.length).toBe(10);
  const id = first.items[0].id;
  expect(queue.draft({ posts: [post] }, id)).toBeTruthy();
  const auto = { ...post, mode: 'auto' };
  expect(queue.draft({ posts: [auto] }, id)).toBe(null);
  expect(queue.count(auto)).toBe(0);
  queue.ingest(auto, comments, cfg, state, true);
  expect(queue.pending(auto, cfg, state).length).toBe(3);
  expect(queue.pending(auto, cfg, state)[0].slug).toBe('s0');
  queue.complete(post.url, 's0');
  expect(queue.pending(auto, cfg, state)[0].slug).toBe('s1');
  queue.prune([]);
  expect(queue.count(auto)).toBe(0);
});
