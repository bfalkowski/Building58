// A reviewer whose reviewOf has another URL form of the same PR (a trailing slash, another case, /files) still
// counts as reviewing it in reviews, Needs you and the Floor's task lookup, as samePr in desk.js says.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-prform-home-'));
process.env.HOME = home;
process.env.USERPROFILE = home;
const PR = 'https://github.com/o/r/pull/31';
const FORM = 'http://github.com/O/R/pull/31/files';

test('reviews, Needs you and the Floor match a reviewer by PR, whatever the URL form', () => {
  const dir = home;
  process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
  const terminal = require('./fake-module.ts').swappable('terminal.ts');
  const tasks = require('./fake-module.ts').swappable('tasks.ts');
  const reviewer = { id: 'r1', sessionId: 'abcdef123456', tail: '', sinceKey: null, heard: true, role: 'reviewer', reviewOf: FORM, exited: false, posted: null, state: 'idle', spoke: true, hooked: true, lastActAt: Date.now() - 1e6, viewers: new Set(), startedAt: new Date().toISOString() };
  const realAll = terminal.all, realList = tasks.list, realPipe = tasks.pipelineOf, realWork = tasks.workOf;
  terminal.all = () => [reviewer];
  tasks.list = () => [{ id: 'k1', ticket: 'T-1', title: 'x', state: 'in_review', pr: PR }];
  try {
    const reviews = require('../reviews.ts');
    assert.ok(reviews.owes('c', PR), 'reviews sees the reviewer');
    assert.ok(!reviews.owes('c', PR + '1'), 'another PR number is not matched');
    assert.ok(reviews.owesReview('c', PR), 'owesReview sees the unposted reviewer');
    assert.ok(!reviews.owesReview('c', PR + '1'));
    assert.ok(reviews.stateOf('c', PR).running, 'reviewing sees the reviewer');
    assert.ok(!(reviews.stateOf('c', PR + '1') || {}).running);
    const dev = { id: 'd1', sessionId: 'fedcba654321', role: 'dev', exited: false, tail: '' };
    terminal.all = () => [dev];
    tasks.workOf = () => ({ pr: FORM });
    assert.strictEqual(reviews.devOf('c', PR), dev, 'devOf finds the Dev by another form of its PR');
    assert.strictEqual(reviews.devOf('c', PR + '1'), null);
    tasks.workOf = realWork;
    terminal.all = () => [reviewer];
    const needsYou = require('../needs-you.ts');
    const row = needsYou.stateOf('c', Date.now()).tasks.find((t) => t.id === 'k1');
    assert.strictEqual(row.reviewRuns, true, 'Needs you sees the reviewer');
    tasks.pipelineOf = () => ({ state: 'green' });
    const desk = require('../floor.ts').floorOf('c', Date.now()).find((r) => r.terminal === 'r1').desk;
    assert.strictEqual(desk.ticket, 'T-1', 'the Floor finds the reviewer\'s task');
    assert.strictEqual(desk.ci, 'green', 'and its pipeline');
    reviewer.posted = { kind: 'comment' };
    assert.strictEqual(needsYou.stateOf('c', Date.now()).tasks.find((t) => t.id === 'k1').reviewRuns, false);
  } finally {
    terminal.all = realAll;
    tasks.list = realList;
    tasks.pipelineOf = realPipe;
    tasks.workOf = realWork;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test.after(() => setImmediate(() => process.exit(process.exitCode || 0)));
