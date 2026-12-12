// The one GitHub pass (467): with ten open PRs one pass makes one call, the checks that ask gh.pr() for a
// PR get it from the pass with no call of their own, and an unchanged PR costs no call.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-pass-'));
process.env.FAKE_GH_DIR = dir;
process.env.GH_CMD = path.join(import.meta.dirname, 'fake-gh.js');
process.env.RELAY_GH_BUDGET = 'off';
process.env.RELAY_STATE_DIR = dir;
const door = require('../gh.ts');
const pass = require('../github-pass.ts');
const { writeAnswers } = require('./helpers.js');

const link = (n) => 'https://github.com/o/r/pull/' + n;
const node = (n, head?) => ({ url: link(n), state: 'OPEN', headRefOid: head || 'h' + n, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', updatedAt: '2026-11-25T10:00:00Z', mergedAt: null, commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: [{ __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] } } } }] } });
const say = (nodes) => writeAnswers(dir, JSON.stringify({ api: { graphql: { data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes } } } } } }));
const log = () => (fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8') : '').split('\n').filter(Boolean);
const ten = Array.from({ length: 10 }, (_, i) => i + 1);

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('with ten open PRs, a pass makes one call, and reading each PR makes none', async () => {
  say(ten.map((n) => node(n)));
  const before = log().length;
  const r = await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual(r.prs, 10);
  assert.ok(r.calls <= 2, 'a small fixed number of calls, got ' + r.calls);
  assert.strictEqual(log().length - before, 1);
  const got = await Promise.all(ten.map((n) => door.pr(link(n))));
  assert.strictEqual(log().length - before, 1, 'gh.pr read all ten from the pass');
  assert.strictEqual(got[3].headRefOid, 'h4');
  assert.deepStrictEqual(got[3].statusCheckRollup[0], { __typename: 'CheckRun', name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' });
});

test('a pass with nothing changed costs the same one call, and keeps the same answer', async () => {
  const first = await door.pr(link(2));
  const before = log().length;
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual(log().length - before, 1);
  assert.strictEqual(await door.pr(link(2)), first, 'the unchanged PR is the same object');
  assert.strictEqual(log().length - before, 1);
});

test('a changed head is read from the next pass, and a fresh ask still goes to GitHub', async () => {
  say(ten.map((n) => node(n, n === 5 ? 'new5' : undefined)).map((x, i) => (i === 4 ? Object.assign(x, { updatedAt: '2026-11-25T11:00:00Z' }) : x)));
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual((await door.pr(link(5))).headRefOid, 'new5');
  const before = log().length;
  await door.pr(link(5), undefined, { fresh: true }).catch(() => {});
  assert.strictEqual(log().length - before, 1);
  assert.ok(log().pop().startsWith('pr view'));
});

test('a PR that left the open list is forgotten, so the next ask goes to GitHub', async () => {
  say(ten.filter((n) => n !== 3).map((n) => node(n)));
  await pass.once(new Map([['o/r', undefined]]));
  const before = log().length;
  await door.pr(link(3)).catch(() => {});
  assert.ok(log().slice(before).some((l) => l.startsWith('pr view')), 'PR 3 was asked of GitHub');
});

test('a PR with more checks than one page holds is not served from the pass', async () => {
  const big: any = node(8);
  big.commits.nodes[0].commit.statusCheckRollup.contexts.pageInfo = { hasNextPage: true };
  say(ten.filter((n) => n !== 3).map((n) => (n === 8 ? big : node(n))));
  await pass.once(new Map([['o/r', undefined]]));
  const before = log().length;
  await door.pr(link(8)).catch(() => {});
  assert.ok(log().slice(before).some((l) => l.startsWith('pr view')));
});

test('owner and name go as strings, so a repo named 123 or true still reads', async () => {
  say([]);
  await pass.once(new Map([['o/123', undefined]]));
  const call = log().pop();
  assert.match(call, /-f owner=o -f name=123/);
  assert.doesNotMatch(call, /-F /);
});

test('Autopilot, PR comments, the PR watch and chat ask the pass, not their own gh pr view', () => {
  for (const file of ['autopilot.ts', 'pr-comments.ts', 'pr-watch.ts', 'chat.ts', 'pipeline.ts']) {
    const text = fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
    assert.ok(/\b(gh|ghDoor|door)\.pr\(/.test(text), file + ' reads PRs with gh.pr()');
    assert.ok(!/\[\s*'pr',\s*'view'/.test(text), file + ' has no gh pr view of its own');
  }
});

test('a PR read while its checks ran is read again when they finish, though its updatedAt did not change', async () => {
  const running = node(11);
  running.commits.nodes[0].commit.statusCheckRollup.contexts.nodes = [{ __typename: 'CheckRun', name: 'pipeline', status: 'IN_PROGRESS', conclusion: null }];
  say([running]);
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual((await door.pr(link(11))).statusCheckRollup[0].status, 'IN_PROGRESS');
  say([node(11)]);
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual((await door.pr(link(11))).statusCheckRollup[0].conclusion, 'SUCCESS', 'the finished check is served, not the copy from before');
});

test('a PR whose merge state changes is read again, though its updatedAt and head did not change (T-533)', async () => {
  say([node(12)]);
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual((await door.pr(link(12))).mergeStateStatus, 'CLEAN');
  say([Object.assign(node(12), { mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' })]);
  await pass.once(new Map([['o/r', undefined]]));
  assert.strictEqual((await door.pr(link(12))).mergeStateStatus, 'DIRTY', 'a conflict that came when main moved is served');
});

test('under 100 calls the pass makes none, and with less than half left the timer waits longer', async () => {
  say([node(21)]);
  const tasks = require('./fake-module.js').swappable('tasks.ts'), real = { channels: tasks.channels, list: tasks.list };
  tasks.channels = () => ['c'];
  tasks.list = () => [{ pr: link(21), repo: undefined, state: 'building' }];
  try {
    Object.assign(door.budget, { remaining: 10, limit: 5000, reset: Date.now() + 60000 });
    let before = log().length;
    assert.deepStrictEqual(await pass.once(new Map([['o/r', undefined]])), { calls: 0, prs: 0 });
    assert.deepStrictEqual(await pass.pass(), { calls: 0, prs: 0 });
    assert.strictEqual(log().length, before, 'a paused pass makes no call');
    Object.assign(door.budget, { remaining: 2000, limit: 5000, reset: Date.now() + 60 * 60 * 1000 });
    assert.strictEqual(door.spacing(), 2);
    const at = Date.now();
    await pass.once(new Map([['o/r', undefined]]));
    before = log().length;
    const now = Date.now;
    try {
      Date.now = () => at + 70 * 1000;
      assert.deepStrictEqual(await pass.pass(), { calls: 0, prs: 0 }, 'one interval later, at half speed, it is not due');
      assert.strictEqual(log().length, before);
      Date.now = () => at + 130 * 1000;
      assert.strictEqual((await pass.pass()).calls, 1, 'two intervals later it reads');
    } finally { Date.now = now; }
  } finally { Object.assign(door.budget, { remaining: null }); Object.assign(tasks, real); }
});
