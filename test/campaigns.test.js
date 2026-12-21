'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesKeyword, directMessage, validPosts, postKeyOf } = require('../campaigns');

test('Persian and English keyword rules', () => {
  const post = { keyword: ['لینک', 'می‌خواهم', 'guide', 'C++'], match: 'word' };
  for (const comment of ['لِينك!', 'من می خواهم', 'Guide please', 'C++!']) assert.ok(matchesKeyword(post, comment));
  assert.equal(matchesKeyword(post, 'guideline'), false);
  assert.ok(matchesKeyword({ ...post, match: 'exact' }, 'GUIDE 🙌'));
  assert.equal(matchesKeyword({ ...post, match: 'exact' }, 'GUIDE please'), false);
  assert.ok(matchesKeyword({ keyword: 'café' }, 'the Cafe'));
  assert.ok(matchesKeyword({ keyword: [] }, 'anything'));
});

test('per-post messages override both defaults and preserve legacy campaigns', () => {
  const messages = { dm: ['old'], dmNewConnection: 'new' };
  const post = { dm: 'سلام {firstName}\n{resourceUrl}', resourceUrl: 'https://example.org/a' };
  for (const connected of [true, false]) {
    assert.equal(directMessage(post, messages, 'علی', connected), 'سلام علی\nhttps://example.org/a');
    assert.equal(directMessage({}, messages, 'Sara', connected), connected ? 'new' : 'old');
  }
});

test('reject unrelated URLs, duplicate campaigns, and missing resources', () => {
  const p = { url: 'https://www.linkedin.com/posts/demo-activity-7390000000000000000', keyword: '', dm: 'hi' };
  const url = 'https://linkedin.com/feed/update/urn:li:activity:7390000000000000000/';
  assert.ok(validPosts([p]));
  assert.equal(postKeyOf(p.url), postKeyOf(url));
  assert.equal(validPosts([p, { ...p, url }]), false);
  for (const edit of [{ url: 'https://linkedin.com.example.com/posts/a' }, { keyword: 2 },
    { dm: '{resourceUrl}' }, { dm: '   ' }, { resourceUrl: 'javascript:bad' }]) {
    assert.equal(validPosts([{ ...p, ...edit }]), false);
  }
});
