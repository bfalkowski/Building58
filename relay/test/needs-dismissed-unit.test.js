'use strict';
// The dismissed list (relay/needs-dismissed.js) with no relay: ids of items with nothing else to tell them apart,
// and which dismissal goes first when the list is full.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dismissed-'));
process.env.RELAY_NEEDS_DISMISSED_FILE = path.join(dir, 'd.json');
const d = require('../needs-dismissed.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('two items of one kind with no session, task, ticket or PR get different ids, so one dismissal hides one', () => {
  const a = { kind: 'skills', line: 'Install the skills A.' }, b = { kind: 'skills', line: 'Install the skills B.' };
  const items = [a, b].map((i) => Object.assign({}, i, { id: d.idOf(i), cause: d.causeOf(i) }));
  assert.notStrictEqual(items[0].id, items[1].id);
  d.dismiss('c1', items[0].id, items[0].cause);
  assert.deepStrictEqual(d.visible('c1', items).map((i) => i.line), ['Install the skills B.']);
});

test('dismissing an id again makes it the newest, so a full list drops the oldest one', () => {
  for (let i = 0; i < 200; i++) d.dismiss('c2', 'id' + i, 'x');
  d.dismiss('c2', 'id0', 'x');
  d.dismiss('c2', 'new', 'x');
  const items = ['id0', 'id1', 'new'].map((id) => ({ id, cause: 'x' }));
  assert.deepStrictEqual(d.visible('c2', items).map((i) => i.id), ['id1']);
});
