import './fixture.js';
import { test, expect } from 'bun:test';
import { matchesKeyword, directMessage, prepareCampaigns, validPosts, postKeyOf } from '../campaigns.js';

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

test('short post links use the activity ID, strip tracking and detect duplicate campaigns', async () => {
  const short = 'https://lnkd.in/p/Abc_1234';
  const share = 'https://www.linkedin.com/posts/demo-share-7390000000000000111-test/';
  const activity = 'https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000222/';
  const calls = [];
  const request = async (url, options) => {
    calls.push(url);
    expect(options.redirect).toBe('manual');
    if (url === short) return Response.redirect(share + '?utm_source=test', 301);
    return new Response('<link rel="canonical" href="https://www.linkedin.com/posts/demo-activity-7390000000000000222-test">');
  };
  const campaign = { url: short + '?tracking=1', mode: 'draft', dm: 'Hi' };
  const posts = [{ ...campaign }];
  expect(await prepareCampaigns(posts, [], request)).toBeNull();
  expect(calls).toEqual([short, share]);
  expect(posts[0]).toEqual({ ...campaign, url: activity });
  expect(await prepareCampaigns([...posts, { ...campaign }], posts, request)).toBe('duplicate_post');
  expect(await prepareCampaigns([{ ...campaign, url: share }], [{ url: share }], request)).toBeNull();
  expect(calls).toHaveLength(4);
});

test('reject off-site redirects, non-post targets and broken short links without following them', async () => {
  let calls = 0;
  for (const target of ['http://127.0.0.1/posts/x', 'https://www.linkedin.com.example.org/posts/x',
    'https://www.linkedin.com/in/member/', 'https://www.linkedin.com:444/posts/x']) {
    const post = { url: 'https://lnkd.in/p/Example', dm: 'Hi' };
    expect(await prepareCampaigns([post], [], async () => {
      calls++;
      return Response.redirect(target);
    })).toBe('unresolved_post_url');
  }
  expect(calls).toBe(4);
  const post = { url: 'https://lnkd.in/p/Example', dm: 'Hi' };
  expect(await prepareCampaigns([post], [], async () => { throw Error('timeout'); })).toBe('unresolved_post_url');
  expect(await prepareCampaigns([{ ...post, url: 'https://lnkd.in.other.test/foo' }], [])).toBe('invalid_post_url');
  expect(await prepareCampaigns([post], [], async () => Response.redirect(
    'https://linkedin.com/feed/update/urn:li:activity:7390000000000000222/?rcm=abc'
  ))).toBeNull();
  expect(post.url).toBe('https://www.linkedin.com/feed/update/urn:li:activity:7390000000000000222/');
});
