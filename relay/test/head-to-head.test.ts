// Head-to-head (relay/head-to-head.ts): a start makes two tasks on one ticket with one skill set each, a failed second start
// takes the first back, neither side merges by itself, and a reviewer's brief names no set.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo } from './helpers.ts';

const SETS = { sets: { ours: { dev: { implement: 'implement' } }, theirs: { dev: { implement: 'tdd' } } } };

test('a head-to-head start makes two tasks on one ticket, one skill set each', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '8' });
  t.after(R.stop);
  const repo = makeRepo(R.home);
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify(SETS));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
  git('add', '.'); git('commit', '-qm', 'sets');
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const start = (id, headToHead?) => R.call('POST', '/tickets/' + id + '/start', headToHead === undefined ? {} : { headToHead });

  await t.test('the start makes two tasks, each in its own checkout and branch', async () => {
    const ticket = await file('Compare skills');
    const r = await start(ticket.id, { sets: ['ours', 'plugins'] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const [a, b] = r.body.tasks;
    assert.deepStrictEqual([a.skillSet, b.skillSet], ['ours', 'plugins']);
    assert.deepStrictEqual([a.headToHead.side, b.headToHead.side], ['a', 'b']);
    assert.strictEqual(a.headToHead.id, b.headToHead.id);
    assert.strictEqual(a.ticket, ticket.id);
    assert.strictEqual(b.ticket, ticket.id);
    assert.notStrictEqual(a.worktree, b.worktree);
    assert.notStrictEqual(a.branch, b.branch);
    assert.ok(fs.existsSync(a.worktree) && fs.existsSync(b.worktree));
    assert.strictEqual((await tasks()).length, 2);
    assert.strictEqual((await start(ticket.id)).status, 409, 'the ticket has its tasks, so a plain start is refused');
  });

  await t.test('a plain start has no side', async () => {
    const ticket = await file('Plain one');
    const r = await start(ticket.id);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.task.headToHead, null);
    assert.strictEqual(r.body.tasks, undefined);
  });

  await t.test('a bad request starts nothing', async () => {
    const before = (await tasks()).length;
    const ticket = await file('Refused ones');
    const cases: [any, string][] = [
      [{ sets: ['ours', 'ours'] }, 'bad_head_to_head'],
      [{ sets: ['ours'] }, 'bad_head_to_head'],
      [{ sets: ['ours', 'theirs'], role: 'reviewer' }, 'not_built'],
      [{ sets: ['ours', 'theirs'], role: 'pm' }, 'bad_head_to_head'],
      ['ours', 'bad_head_to_head']
    ];
    for (const [h, error] of cases) assert.strictEqual((await start(ticket.id, h)).body.error, error, JSON.stringify(h));
    assert.strictEqual((await tasks()).length, before);
  });

  await t.test('a second set that does not exist takes the first Dev back, and the ticket stays Ready', async () => {
    const before = (await tasks()).length, branches = git('branch', '--list', 'task/*');
    const ticket = await file('Half start');
    const r = await start(ticket.id, { sets: ['theirs', 'nope'] });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.error, 'bad_skill_set');
    assert.match(r.body.message, /first was taken back/);
    assert.strictEqual((await tasks()).length, before, 'no task is left');
    assert.strictEqual(git('branch', '--list', 'task/*'), branches, 'no branch is left');
    assert.strictEqual((await R.call('GET', '/tickets/' + ticket.id)).body.ticket.status, 'ready');
  });
});

test('the Lead and Autopilot never merge a side of a head-to-head, and the person can', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  process.env.RELAY_STATE_DIR = scratch;
  process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
  const h2h = await import('../head-to-head.ts');
  const autopilot = await import('../autopilot.ts');
  const HEAD = 'a'.repeat(40);
  const pr = { state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  const verdict = { kind: 'merge', commit: HEAD, posted: true };
  const decide = (byPerson, task) => autopilot.decideFor(byPerson, pr, ['relay/x.ts'], verdict, false, undefined, 'ch', task, { verdicts: [verdict] });
  const plain = { id: 'p', pr: 'https://github.com/o/r/pull/1', base: 'main' };
  const side = { ...plain, headToHead: { id: 'abc', side: 'a', role: 'dev' } };
  assert.strictEqual(decide(false, plain).act, 'merge', 'the same PR on a plain task would merge');
  const step = decide(false, side);
  assert.strictEqual(step.act, 'person');
  assert.strictEqual(step.reason, 'head-to-head');
  assert.match(step.why, /only a person merges it/);
  assert.strictEqual(decide(true, side).act, 'merge', 'the person can pick it');
  assert.strictEqual(h2h.step(plain), null);
  const sides = [plain, side, { ...side, headToHead: { id: 'abc', side: 'b' } }, { ...side, headToHead: { id: 'other', side: 'a' } }];
  assert.deepStrictEqual(h2h.pairOf(sides, side).map((x) => x.headToHead.side), ['a', 'b']);
});

test('a reviewer\'s brief names no skill set', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-brief-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  process.env.RELAY_STATE_DIR = scratch;
  process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
  const top = path.join(scratch, 'repo');
  fs.mkdirSync(path.join(top, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(top, '.claude', 'skill-sets.json'), JSON.stringify({ sets: { 'alpha-set': { reviewer: { 'code-review': 'x' } }, 'beta-set': { reviewer: { 'code-review': 'y' } } } }));
  const checkouts = await import('../checkouts.ts');
  const one = checkouts.reviewPrompt(null, 'Review PR 1.', ' Commit abc.', top, '');
  const two = checkouts.reviewPrompt(null, 'Review PR 2.', ' Commit def.', top, '');
  for (const text of [one, two]) {
    assert.doesNotMatch(text, /alpha-set|beta-set/);
    assert.doesNotMatch(text, /skill set/i);
  }
  assert.strictEqual(one.replace('PR 1', 'PR').replace('abc', 'X'), two.replace('PR 2', 'PR').replace('def', 'X'), 'both sides get the same brief');
});
