'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('activity refresh preserves partial discussions and replaces complete snapshots per owner', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  process.env.DATA_DIR = dir;
  const { savePost, listComments, report } = require('../activity');
  const post = { id: '7473339094333464576', total: 52 };
  const items = Array.from({ length: 52 }, (_, i) => ({
    id: String(i), name: 'Author', slug: i ? 'reader' : 'me', text: String(i),
  }));
  savePost('me', post, items);
  savePost('me', post, items.slice(0, 4));
  const snapshot = report('me');
  assert.equal(snapshot.unique, 1);
  assert.equal(snapshot.posts[0].mine, 1);
  assert.equal(snapshot.posts[0].loaded, 52);
  assert.equal(snapshot.posts[0].partial, true);
  assert.equal(listComments('me', post.id, 0).length, 50);
  assert.equal(listComments('me', post.id, 50).length, 2);
  assert.deepEqual(listComments('other', post.id, 0), []);
  savePost('me', { ...post, total: 1 }, items.slice(0, 1));
  assert.equal(report('me').unique, 0);
  assert.equal(report('me').posts[0].partial, false);
  assert.equal(listComments('me', post.id, 0).length, 1);
});
