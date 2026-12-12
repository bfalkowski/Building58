// Main's CI polls only branches that an open task uses, that a task finished on lately, or that Autopilot
// asked about lately (T-397 follow-up).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
process.env.RELAY_MAIN_CI_POLL_SECONDS = '1';
const test = require('node:test');
const assert = require('node:assert');
const door = require('./fake-module.js').swappable('gh.ts');
const tasks = require('./fake-module.js').swappable('tasks.ts');
const mainCi = require('../main-ci.ts');
const stuck = require('../stuck.ts');

const realNow = Date.now;
const start = realNow();
let later = 0;
const advance = (seconds) => { later += seconds * 1000; Date.now = () => start + later; };
test.afterEach(() => { Date.now = realNow; later = 0; });

const RED = JSON.stringify([{ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://example.test/run/1', headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-11-20T10:00:00Z' }]);
const lineOf = (channel, repo) => stuck.list(channel).some((s) => s.id === 'main ' + repo + ' main');

test('a ticket branch Autopilot stopped asking about, and an old done task, are dropped', async () => {
  const asked = [];
  door.exec = async (args) => { asked.push(args[3]); return { stdout: '[]' }; };
  tasks.channels = () => ['c'];
  tasks.list = () => [{ repo: '/nowhere/a', base: 'old', state: 'done' }, { repo: '/nowhere/a', base: 'open', state: 'building' }];
  await mainCi.check('c', '/nowhere/a', 'ready-ticket');
  await mainCi.poll();
  assert.deepStrictEqual([...new Set(asked)].sort(), ['open', 'ready-ticket'], 'a done task never seen open is not asked about');
  advance(4);
  asked.length = 0;
  await mainCi.poll();
  assert.deepStrictEqual([...new Set(asked)], ['open']);
});

test('a red ticket branch leaves Needs you once Autopilot stops asking about it', async () => {
  door.exec = async () => ({ stdout: RED });
  tasks.channels = () => ['t'];
  tasks.list = () => [{ repo: '/nowhere/t', base: 'main', state: 'building' }, { repo: '/nowhere/u', base: 'main', state: 'building' }];
  await mainCi.check('t', '/nowhere/t', 'ticket-branch');
  await mainCi.poll();
  assert.strictEqual(mainCi.redOf('t').filter((m) => m.branch === 'ticket-branch').length, 1);
  tasks.list = () => [];
  advance(4);
  await mainCi.poll();
  assert.deepStrictEqual(mainCi.redOf('t'), []);
});

test('a branch stays asked about after its last task is done, so the merge\'s own CI run is seen', async () => {
  const open = { v: [{ repo: '/nowhere/b', base: 'main', state: 'building' }] };
  let runs = '[]';
  door.exec = async () => ({ stdout: runs });
  tasks.channels = () => ['d'];
  tasks.list = () => open.v;
  await mainCi.poll();
  assert.deepStrictEqual(mainCi.redOf('d'), []);
  open.v = [{ repo: '/nowhere/b', base: 'main', state: 'done' }];
  runs = RED;
  advance(10);
  await mainCi.poll();
  assert.strictEqual(mainCi.redOf('d').length, 1, 'the run that the merge started failed, and it shows');
  assert.ok(lineOf('d', '/nowhere/b'));
  advance(20);
  await mainCi.poll();
  assert.deepStrictEqual(mainCi.redOf('d'), []);
  assert.ok(!lineOf('d', '/nowhere/b'), 'long after the merge, the line leaves Needs you');
});

test('a done task whose base an open task shares keeps it asked about', async () => {
  const asked = [];
  door.exec = async (args) => { asked.push(args[3]); return { stdout: '[]' }; };
  tasks.channels = () => ['s'];
  tasks.list = () => [{ repo: '/nowhere/s', base: 'main', state: 'done' }, { repo: '/nowhere/s', base: 'main', state: 'building' }];
  advance(1000);
  await mainCi.poll();
  assert.deepStrictEqual([...new Set(asked)], ['main']);
});

test('under 100 calls main\'s CI asks nothing and keeps its last answer, and below half it asks less often', async () => {
  const asked = [];
  door.exec = async (args) => { asked.push(args[3]); return { stdout: RED }; };
  tasks.channels = () => ['p'];
  tasks.list = () => [{ repo: '/nowhere/p', base: 'main', state: 'building' }];
  try {
    await mainCi.poll();
    assert.strictEqual(asked.length, 1);
    assert.strictEqual(mainCi.redOf('p').length, 1);
    Object.assign(door.budget, { remaining: 2000, limit: 5000, reset: Date.now() + 60 * 60 * 1000 });
    advance(1.5);
    await mainCi.poll();
    assert.strictEqual(asked.length, 1, 'at half speed, 1.5 intervals is too soon');
    advance(1);
    await mainCi.poll();
    assert.strictEqual(asked.length, 2, 'after 2 intervals it asks again');
    Object.assign(door.budget, { remaining: 10, limit: 5000, reset: Date.now() + 60 * 60 * 1000 });
    advance(100);
    await mainCi.poll();
    assert.strictEqual((await mainCi.check('p', '/nowhere/p', 'main')).state, 'red', 'check answers from what it kept');
    assert.strictEqual(await mainCi.check('p', '/nowhere/q', 'main'), null, 'a branch never read waits for the reset');
    assert.strictEqual(asked.length, 2, 'paused, it asked nothing');
    assert.strictEqual(mainCi.redOf('p').length, 1, 'the red line stays on Needs you');
  } finally { Object.assign(door.budget, { remaining: null }); }
});
