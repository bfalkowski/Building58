// The Dev's brief is typed into the session as one paste (relay/typed.js). Paste arrives whole at any
// length tried (70000 bytes through the fake claude, 2942 characters with a real one), so no limit in the
// path cuts it. This keeps the brief to a size a person can still read, and names the size when it grows.
'use strict';
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const tasks = require('../tasks.js');
const { PASTE_FROM } = require('../typed.js');

const BUDGET = 9000;
const worktree = path.join(__dirname, '..', '..');
const widest = { title: 'A title of the longest kind the room takes, written out so the brief carries it', worktree, branch: 'task/a-title-of-the-longest-kind-aaaaaa', base: 'main', ticket: '999',
  baseNote: 'You started from local commits on main that are not on origin, so your pull request will include them. Say so when you open it.', env: { file: '.env', ports: [41052, 41053] } };

test('the Dev brief stays under ' + BUDGET + ' bytes, and goes in as a paste', () => {
  const size = Buffer.byteLength(tasks.briefing(widest));
  assert.ok(size < BUDGET, 'The Dev brief is ' + size + ' bytes, over the ' + BUDGET + ' byte budget. Shorten it, or raise BUDGET in relay/test/brief-size.test.js on purpose.');
  assert.ok(size >= PASTE_FROM, 'The Dev brief is ' + size + ' bytes, under ' + PASTE_FROM + ', so it would be typed as keys, not pasted (relay/typed.js).');
});
