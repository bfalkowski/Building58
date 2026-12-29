// 1940 part 1 (and 1969 part 2 in relay/test/waits-states.test.ts): the work table (relay/waits.ts). Every way a task goes to Waiting on you writes its row in the same call, with a
// reason code, an owner, a step and a look again time, and leaving Waiting on you drops it. In process, with its own state folder.
import fs from 'fs';
import { execFileSync } from 'child_process';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'waits-')));
const CH = 'room', OTHER = 'other';
Object.assign(process.env, { RELAY_STATE_DIR: dir });
const task = (id, state, extra?) => ({ id, ticket: 'T-' + id, title: 'Task ' + id, state, by: 'Autopilot', pr: null, repo: dir, worktree: dir, base: 'main', owner: null, history: [], ...extra });
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({
  [CH]: [task('old', 'waiting_on_you', { history: [{ at: '2026-12-01T10:00:00.000Z', type: 'moved', from: 'building', to: 'waiting_on_you', by: 'you', note: 'Look at this.' }] }), task('busy', 'building')],
  [OTHER]: [task('old', 'waiting_on_you')]
}));
fs.writeFileSync(path.join(dir, 'waits.json'), JSON.stringify({
  [CH + ' task busy']: { item: { kind: 'task', id: 'busy' }, channel: CH, state: 'waiting_on_you', owner: 'you', code: 'moved', reason: 'stale', pr: null, since: '2026-12-01T10:00:00.000Z', lookAt: '2026-12-01T11:00:00.000Z', step: 4, tries: 0 }
}));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const tasks = await import('../tasks.ts');
const waits = await import('../waits.ts');
const runs = await import('../autopilot-runs.ts');
const onDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'waits.json'), 'utf8'));
const make = (id, state = 'in_review') => { const t: any = task(id, state, { pr: 'https://github.com/acme/widgets/pull/7' }); (tasks.list(CH) as any[]).push(t); return t; };

test('at start a task in Waiting on you with no row gets one, and a row of a task that does not wait is dropped', () => {
  const row = waits.get(CH, { id: 'old' });
  assert.ok(row, 'the task found waiting has a row');
  assert.deepStrictEqual([row.code, row.owner, row.step, row.since, row.reason], ['unknown', 'you', 4, '2026-12-01T10:00:00.000Z', 'Look at this.']);
  assert.ok(waits.get(OTHER, { id: 'old' }), 'the same id in another channel has its own row');
  assert.strictEqual(waits.get(CH, { id: 'busy' }), null, 'a stale row of a task that builds is gone');
  assert.strictEqual(Object.keys(onDisk()).length, 2);
});

test('every hand-over reason the relay can write gives a row with an owner, a step, and a look again time after since', () => {
  const codes = Object.keys(runs.REASONS).concat(['moved']);
  assert.ok(codes.length >= 20);
  for (const code of codes) {
    const t = make('c-' + code);
    tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code, why: 'Because of ' + code + '.' });
    const row = waits.get(CH, t);
    assert.ok(row, code);
    assert.deepStrictEqual([row.code, row.state, row.reason, row.pr, row.item], [code, 'waiting_on_you', 'Because of ' + code + '.', t.pr, { kind: 'task', id: t.id }], code);
    assert.ok(['relay', 'you'].includes(row.owner) && row.step >= 1 && row.step <= 4, code);
    assert.ok(Date.parse(row.lookAt) > Date.parse(row.since), code);
    assert.deepStrictEqual(onDisk()[CH + ' task ' + t.id], row, 'the row is on disk');
  }
});

test('a task with no pr gets a row too', () => {
  const t = make('nopr', 'building');
  t.pr = null;
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'dev-gone', why: 'Its Dev ended.' });
  assert.deepStrictEqual([waits.get(CH, t).pr, waits.get(CH, t).owner, waits.get(CH, t).step], [null, 'relay', 2]);
});

test('a move with no reason still leaves a row (moved, the person), and every owner code is a real reason', () => {
  const t = make('plain');
  tasks.setState(CH, t, 'waiting_on_you', 'you', 'Look at this one.');
  assert.deepStrictEqual([waits.get(CH, t).code, waits.get(CH, t).owner, waits.get(CH, t).reason], ['moved', 'you', 'Look at this one.']);
  for (const code of Object.keys(waits.OWNERS)) assert.ok(code in runs.REASONS, code);
  assert.deepStrictEqual(waits.ownerOf('news-untold'), ['relay', 1]);
  assert.deepStrictEqual(waits.ownerOf('rounds'), ['you', 4]);
});

test('leaving Waiting on you drops the row, and a move into building writes none', () => {
  const t = make('leave');
  tasks.setState(CH, t, 'building', 'relay', 'x');
  assert.strictEqual(waits.get(CH, t), null, 'building does not wait, no row');
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'ci-red', why: 'CI failed.' });
  assert.ok(waits.get(CH, t));
  tasks.setState(CH, t, 'in_review', 'Autopilot', 'back');
  assert.strictEqual(waits.get(CH, t).code, 'review', 'review is a state that waits, so it has its own row');
  tasks.setState(CH, t, 'building', 'Autopilot', 'again');
  assert.strictEqual(waits.get(CH, t), null);
  assert.strictEqual(onDisk()[CH + ' task leave'], undefined);
});

test('handed over again for the same reason keeps since and the tries, for another reason starts over', () => {
  const t = make('again');
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'ci-red', why: 'one' });
  const first = waits.get(CH, t);
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'ci-red', why: 'two' });
  const second = waits.get(CH, t);
  assert.deepStrictEqual([second.since, second.reason], [first.since, 'two']);
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'rounds', why: 'three' });
  assert.strictEqual(waits.get(CH, t).code, 'rounds');
});

test('a reason is cut to one line', () => {
  const t = make('long');
  tasks.setState(CH, t, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'stalled', why: 'a\nb ' + 'x'.repeat(1000) });
  assert.ok(!/\n/.test(waits.get(CH, t).reason) && waits.get(CH, t).reason.length <= 301);
});

const hooks = await import('../hooks.ts');
const repo = path.join(dir, 'repo');
const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...a]);
fs.mkdirSync(repo);
git('init', '-q', '-b', 'main');
fs.writeFileSync(path.join(repo, 'a'), 'a');
git('add', 'a');
git('commit', '-qm', 'base');
const gone = (id, state, extra?) => {
  const worktree = path.join(dir, 'wt-' + id);
  git('worktree', 'add', '-q', '-b', 'b-' + id, worktree);
  const t: any = task(id, state, { repo, worktree, branch: 'b-' + id, ...extra });
  (tasks.list(CH) as any[]).push(t);
  return t;
};
const rowOf = (id) => onDisk()[CH + ' task ' + id];

test('a task taken out while it waits takes its row with it: abandon, start over and clean up', async () => {
  const a = gone('ab', 'building');
  tasks.setState(CH, a, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'dev-gone', why: 'gone' });
  assert.ok(rowOf('ab'));
  await tasks.abandon(CH, a);
  assert.strictEqual(rowOf('ab'), undefined, 'abandon');
  assert.strictEqual(tasks.list(CH).includes(a), false);

  const d = gone('di', 'building', { ticket: 'T-di' });
  tasks.setState(CH, d, 'waiting_on_you', 'Autopilot', 'x', undefined, { code: 'stalled', why: 'stalled' });
  assert.ok(rowOf('di'));
  const was = hooks.taskUndo.fn;
  hooks.taskUndo.fn = async () => { throw new Error('no store'); };
  assert.strictEqual((await tasks.discard(CH, d))[0], 502, 'refused when the ticket cannot go back');
  assert.ok(rowOf('di'), 'a refused start over keeps the row');
  hooks.taskUndo.fn = async () => {};
  try { assert.strictEqual((await tasks.discard(CH, d))[0], 200); } finally { hooks.taskUndo.fn = was; }
  assert.strictEqual(rowOf('di'), undefined, 'start over');

  const c = gone('cl', 'done');
  waits.put(CH, c, 'waiting_on_you', 'moved', 'a row left behind');
  assert.ok(rowOf('cl'));
  assert.strictEqual((await tasks.clean(CH, c, {}))[0], 200);
  assert.strictEqual(rowOf('cl'), undefined, 'clean up');
});
