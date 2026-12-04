'use strict';
// A reviewer whose reviewOf has another URL form of the same PR (a trailing slash, another case, /files) still
// counts as reviewing it in reviews, Needs you and the Floor's task lookup, as samePr in desk.js says.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-prform-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const PR = 'https://github.com/o/r/pull/31';
const FORM = 'http://github.com/O/R/pull/31/files';

test('reviews, Needs you and the Floor match a reviewer by PR, whatever the URL form', () => {
  const dir = home;
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const terminal = require('../terminal.js');
  const tasks = require('../tasks.js');
  const reviewer = { id: 'r1', sessionId: 'abcdef123456', tail: '', sinceKey: null, heard: true, role: 'reviewer', reviewOf: FORM, exited: false, posted: null, startedAt: new Date().toISOString() };
  const realAll = terminal.all, realList = tasks.list;
  terminal.all = () => [reviewer];
  tasks.list = () => [{ id: 'k1', ticket: 'T-1', title: 'x', state: 'in_review', pr: PR }];
  try {
    const reviews = require('../reviews.js');
    assert.ok(reviews.owes('c', PR), 'reviews sees the reviewer');
    assert.ok(!reviews.owes('c', PR + '1'), 'another PR number is not matched');
    const needsYou = require('../needs-you.js');
    const row = needsYou.stateOf('c', Date.now()).tasks.find((t) => t.id === 'k1');
    assert.strictEqual(row.reviewRuns, true, 'Needs you sees the reviewer');
    reviewer.posted = { kind: 'comment' };
    assert.strictEqual(needsYou.stateOf('c', Date.now()).tasks.find((t) => t.id === 'k1').reviewRuns, false);
  } finally {
    terminal.all = realAll;
    tasks.list = realList;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.after(() => setImmediate(() => process.exit(process.exitCode || 0)));
