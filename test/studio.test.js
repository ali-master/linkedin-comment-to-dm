'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reply-studio-'));
process.env.DATA_DIR = dir;
const queue = require('../queue');
const { compile, validPosts } = require('../campaigns');
const { loadConfig, loadState } = require('../storage');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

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
  assert.equal(output.branch, 0);
  assert.equal(output.text, 'Ali: لینک https://example.org/a');
  assert.equal(output.reply, 'سلام Ali');
  assert.equal(output.reaction, 'like');
  assert.equal(match({ ...c, text: 'ویدیوی من' }).text, 'video ویدیوی من');
  const other = match({ ...c, text: 'sources' });
  assert.equal(other.text, 'else Ali A');
  assert.equal(other.reaction, '');
  assert.equal(compile({ ...post, keyword: 'foo' })(c), null);
  assert.equal(compile({ ...post, rules: post.rules.slice().reverse() })(c).text, 'video ویدیو و لينك');
});

test('reject invalid modes, empty conditions, unknown actions and file paths', () => {
  assert.ok(validPosts([post]));
  for (const edit of [{ mode: 'send' }, { rules: [{ keyword: [], dm: 'bad' }] }, { reaction: 'spam' },
    { attachment: { id: '../../config.json', name: 'file' } }, { rules: [{ keyword: 'ok', dm: '{resourceUrl}' }] }]) {
    assert.equal(validPosts([{ ...post, ...edit }]), false);
  }
});

test('repeat scans, drafts, pagination, stale jobs and delivery batches', () => {
  const cfg = { ...loadConfig(), mySlug: 'me', maxProfileVisitsPerRun: 3 };
  const state = loadState();
  const comments = Array.from({ length: 60 }, (_, i) => ({ slug: 's' + i, name: 'Test', text: 'لینک' }));
  comments.push(comments[0], { ...comments[0], slug: 'me' });
  assert.equal(queue.ingest(post, comments, cfg, state, true).added, 60);
  assert.equal(queue.ingest(post, comments, cfg, state, true).added, 0);
  const first = queue.list(post);
  assert.equal(first.items.length, 50);
  assert.equal(queue.list(post, first.items.at(-1).id).items.length, 10);
  const id = first.items[0].id;
  assert.ok(queue.draft({ posts: [post] }, id));
  const auto = { ...post, mode: 'auto' };
  assert.equal(queue.draft({ posts: [auto] }, id), null);
  assert.equal(queue.count(auto), 0);
  queue.ingest(auto, comments, cfg, state, true);
  assert.equal(queue.pending(auto, cfg, state).length, 3);
  assert.equal(queue.pending(auto, cfg, state)[0].slug, 's0');
  queue.complete(post.url, 's0');
  assert.equal(queue.pending(auto, cfg, state)[0].slug, 's1');
  queue.prune([]);
  assert.equal(queue.count(auto), 0);
});
