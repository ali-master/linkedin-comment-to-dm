import './fixture.js';
import { test, expect } from 'bun:test';
import { matchesKeyword, directMessage, validPosts, postKeyOf } from '../campaigns.js';

test('Persian and English keyword rules', () => {
  const post = { keyword: ['لینک', 'می‌خواهم', 'guide', 'C++'], match: 'word' };
  for (const comment of ['لِينك!', 'من می خواهم', 'Guide please', 'C++!']) expect(matchesKeyword(post, comment)).toBeTruthy();
  expect(matchesKeyword(post, 'guideline')).toBe(false);
  expect(matchesKeyword({ ...post, match: 'exact' }, 'GUIDE 🙌')).toBeTruthy();
  expect(matchesKeyword({ ...post, match: 'exact' }, 'GUIDE please')).toBe(false);
  expect(matchesKeyword({ keyword: 'café' }, 'the Cafe')).toBeTruthy();
  expect(matchesKeyword({ keyword: [] }, 'anything')).toBeTruthy();
});

test('per-post messages override both defaults and preserve legacy campaigns', () => {
  const messages = { dm: ['old'], dmNewConnection: 'new' };
  const post = { dm: 'سلام {firstName}\n{resourceUrl}', resourceUrl: 'https://example.org/a' };
  for (const connected of [true, false]) {
    expect(directMessage(post, messages, 'علی', connected)).toBe('سلام علی\nhttps://example.org/a');
    expect(directMessage({}, messages, 'Sara', connected)).toBe(connected ? 'new' : 'old');
  }
});

test('reject unrelated URLs, duplicate campaigns, and missing resources', () => {
  const p = { url: 'https://www.linkedin.com/posts/demo-activity-7390000000000000000', keyword: '', dm: 'hi' };
  const url = 'https://linkedin.com/feed/update/urn:li:activity:7390000000000000000/';
  expect(validPosts([p])).toBeTruthy();
  expect(postKeyOf(p.url)).toBe(postKeyOf(url));
  expect(validPosts([p, { ...p, url }])).toBe(false);
  for (const edit of [{ url: 'https://linkedin.com.example.com/posts/a' }, { keyword: 2 },
    { dm: '{resourceUrl}' }, { dm: '   ' }, { resourceUrl: 'javascript:bad' }]) {
    expect(validPosts([{ ...p, ...edit }])).toBe(false);
  }
});
