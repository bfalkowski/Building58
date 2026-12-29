// The request budget of relay/gh.ts (T-1951 part 2): the limit is read from the X-RateLimit headers of an answer, under 20 percent
// only writes and the reserve read go out, at 0 nothing goes out until the reset (fake clock, no sleep), and the push and the
// Needs you item are made once for each limit window.
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import test from 'node:test';
import assert from 'node:assert';
import { writeAnswers, until } from './helpers.ts';

const { mock } = test;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-request-budget-'));
process.env.FAKE_GH_DIR = dir;
process.env.GH_CMD = path.join(import.meta.dirname, 'fake-gh.ts');
process.env.RELAY_GH_BUDGET = 'off';
const PR = 'https://github.com/o/r/pull/7', R = 'repos/o/r/issues/7/comments';
const say = (more) => writeAnswers(dir, JSON.stringify(Object.assign({ prs: { [PR]: { state: 'OPEN', headRefOid: 'abc', statusCheckRollup: [] } }, pages: { [R]: [[{ id: 1 }]] } }, more)));
const pushes = [];
const hook = http.createServer((req, res) => { let t = ''; req.on('data', (c) => { t += c; }); req.on('end', () => { pushes.push(JSON.parse(t)); res.writeHead(200).end('ok'); }); });
await new Promise<void>((r) => hook.listen(0, '127.0.0.1', () => r()));
process.env.RELAY_ALERT_URL = 'http://127.0.0.1:' + (hook.address() as any).port + '/t';
const START = Date.now();
mock.timers.enable({ apis: ['Date'], now: START });
const door = await import('../gh.ts');
const plan = await import('../needs-you-plan.ts');
const calls = () => (fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8') : '').split('\n').filter(Boolean);
const set = (remaining, resetInMs = 60 * 60 * 1000) => Object.assign(door.budget, { remaining, limit: 5000, reset: Date.now() + resetInMs });
test.after(() => { mock.timers.reset(); hook.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('the budget is read from the X-RateLimit headers of a page, and the lower share stays', async () => {
  say({ rateHeaders: { limit: 5000, remaining: 900, reset: START + 3600000 } });
  Object.assign(door.budget, { remaining: null, limit: null, reset: null });
  await door.pages(R);
  assert.deepStrictEqual({ remaining: door.budget.remaining, limit: door.budget.limit, reset: door.budget.reset }, { remaining: 900, limit: 5000, reset: Math.floor((START + 3600000) / 1000) * 1000 });
  assert.ok(door.paused(), '900 of 5000 is under 20 percent');
  say({ rateHeaders: { limit: 5000, remaining: 4000, reset: START + 3600000 } });
  await door.pages(R + '?x=1', { reserve: true });
  assert.strictEqual(door.budget.remaining, 900, 'a higher share does not replace a lower one in the same window');
});

test('under 20 percent only writes and the reserve read go out, and a refused read makes no call', async () => {
  say({});
  set(900);
  const before = calls().length;
  const read = await door.exec(['api', 'repos/o/r/pulls/7/reviews']);
  assert.match(read.stderr, /under 20 percent/);
  await assert.rejects(door.run(['pr', 'view', PR, '--json', 'state']), /only writes/);
  assert.strictEqual(calls().length, before, 'no read went out');
  await door.exec(['pr', 'comment', PR, '--body-file', '-']);
  await door.exec(['api', 'repos/o/r/issues/7/labels', '-X', 'POST', '-f', 'a=b']);
  await door.exec(['api', 'graphql', '-f', 'query=mutation { addStar(input: {}) { clientMutationId } }']);
  assert.strictEqual(calls().length - before, 3, 'a GraphQL mutation went out');
  const gql = await door.exec(['api', 'graphql', '-f', 'query=query { viewer { login } }']);
  assert.match(gql.stderr, /only writes/, 'a GraphQL read is refused');
  assert.strictEqual(calls().length - before, 3, 'no GraphQL read went out');
  await door.exec(['pr', 'merge', PR, '--merge']);
  assert.strictEqual(calls().length - before, 4, 'a comment, a label post, a mutation and a merge went out');
  await door.exec(['pr', 'view', PR, '--json', 'state'], { reserve: true });
  assert.strictEqual(calls().length - before, 5, 'the reserve read went out');
  set(1500);
  await door.exec(['pr', 'view', PR, '--json', 'state']);
  assert.strictEqual(calls().length - before, 6, 'at 30 percent a read goes out');
});

test('at 0 no request goes out until the reset, one goes out after it, and nothing retries', async () => {
  say({});
  door.forget(PR);
  set(0, 10 * 60 * 1000);
  const before = calls().length;
  for (const args of [['pr', 'view', PR], ['pr', 'merge', PR, '--merge'], ['pr', 'comment', PR]]) {
    for (const opts of [{}, { reserve: true }]) {
      const r = await door.exec(args, opts);
      assert.ok(r.err && r.err.code === 'RATE_BUDGET', args.join(' ') + ' is refused at 0');
      assert.match(r.stderr, /until \d\d:\d\dZ/);
    }
  }
  await assert.rejects(door.pr(PR, undefined, { fresh: true, reserve: true }));
  assert.strictEqual(calls().length, before, 'no request at 0');
  await door.exec(['api', 'rate_limit'], { quiet: true });
  assert.strictEqual(calls().length - before, 1, 'the free rate_limit read still goes');
  mock.timers.tick(10 * 60 * 1000 - 1);
  assert.ok((await door.exec(['pr', 'merge', PR, '--merge'])).err, 'one millisecond before the reset');
  mock.timers.tick(1);
  const after = await door.exec(['pr', 'view', PR, '--json', 'state']);
  assert.ok(!after.err, 'at the reset it goes out by itself');
  assert.strictEqual(calls().length - before, 2);
  assert.strictEqual(door.limitOf(), null);
  assert.ok(!door.paused());
});

test('one push for each limit window, and the Needs you item is there until the reset only', async () => {
  pushes.length = 0;
  set(0, 5 * 60 * 1000);
  const reset = door.budget.reset;
  await door.exec(['pr', 'view', PR]);
  await door.exec(['pr', 'view', PR]);
  await door.exec(['pr', 'merge', PR, '--merge']);
  await until(() => pushes.length > 0, 'the push to arrive');
  assert.strictEqual(pushes.length, 1, 'one push for the window');
  assert.match(pushes[0].what, /^GitHub limit hit: Nothing to do: the relay starts again by itself at \d\d:\d\dZ\.$/);
  const item = (limit) => plan.listOf({ githubLimit: limit }).filter((i) => i.kind === 'github-limit');
  assert.strictEqual(item(door.limitOf()).length, 1);
  assert.match(item(door.limitOf())[0].line, new RegExp(new Date(reset).toISOString().slice(0, 16).replace('T', ' ')));
  assert.strictEqual(item(door.limitOf()).length, 1, 'one item however often the list is read');
  mock.timers.tick(5 * 60 * 1000);
  assert.strictEqual(door.limitOf(), null);
  assert.strictEqual(item(door.limitOf()).length, 0, 'the item goes at the reset');
  set(0, 5 * 60 * 1000);
  await door.exec(['pr', 'view', PR]);
  await until(() => pushes.length > 1, 'the push of the next window');
  assert.strictEqual(pushes.length, 2, 'a new window pushes again');
});
