// 2116: handBackWhenClear through the pass (relay/autopilot.ts look), in process with a fake gh and real git checkouts.
// Four hand-overs wait in waiting_on_you, each next to one whose reason still holds: red CI where a newer head is in CI,
// a stall on a red main that is green again, and work left out where the tracked files are now clean (a scratch file
// is no work). One pass moves the ended ones back and leaves the others. The pass is called directly, so no timer decides when.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'handover-2116-')));
const ghDir = path.join(dir, 'gh');
fs.mkdirSync(ghDir);
const CH = 'room';
const OLD = 'a'.repeat(40), NEW = 'b'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
Object.assign(process.env, { RELAY_STATE_DIR: dir, GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0', RELAY_SETTINGS_FILE: path.join(dir, 'settings.json') });
const handedAt = '2026-12-28T10:00:00.000Z';
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
function repo(name) {
  const d = path.join(dir, name);
  fs.mkdirSync(d);
  sh(d, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\n');
  sh(d, 'add', 'a.txt'); sh(d, 'commit', '-qm', 'one');
  return { d, head: sh(d, 'rev-parse', 'HEAD') };
}
const prUrl = (n) => 'https://github.com/acme/widgets/pull/' + n;
const STALL = 'Nothing moved it for 30 minutes (Waiting: main is red (CI https://github.com/acme/widgets/actions/runs/1)).';
const LEFT = 'Its Dev stopped, but its checkout has uncommitted changes, so the PR does not hold all its work.';
const specs = [
  { id: 'ci-new', n: 1, reason: 'ci-red', why: 'CI failed on the reviewed commit.', head: OLD, now: NEW, rollup: [], stays: false },
  { id: 'ci-same', n: 2, reason: 'ci-red', why: 'CI failed on the reviewed commit.', head: OLD, now: OLD, rollup: [], stays: true },
  { id: 'ci-same-green', n: 8, reason: 'ci-red', why: 'CI failed on the reviewed commit.', head: OLD, now: OLD, rollup: GREEN, stays: false },
  { id: 'main-green', n: 3, reason: 'stalled', why: STALL, head: OLD, now: OLD, rollup: GREEN, main: 'green', stays: false },
  { id: 'main-red', n: 4, reason: 'stalled', why: STALL, head: OLD, now: OLD, rollup: GREEN, main: 'red', stays: true },
  { id: 'left-scratch', n: 5, reason: 'work-left-out', why: LEFT, rollup: GREEN, checkout: 'scratch', stays: false },
  { id: 'left-tracked', n: 6, reason: 'work-left-out', why: LEFT, rollup: GREEN, checkout: 'tracked', stays: true },
  { id: 'left-pushed', n: 7, reason: 'work-left-out', why: LEFT, rollup: GREEN, checkout: 'clean', stays: false },
];
const prs = {}, taskList = [], answers = { prs: {}, api: {}, runs: [] as any[] };
const workdirs = {};
for (const s of specs as any[]) {
  const url = prUrl(s.n), r = repo(s.id);
  workdirs[s.id] = r.d;
  if (s.checkout === 'scratch') fs.writeFileSync(path.join(r.d, '.reply.md'), 'draft\n');
  if (s.checkout === 'tracked') fs.writeFileSync(path.join(r.d, 'a.txt'), 'two\n');
  s.head = s.head || r.head; s.now = s.now || r.head;
  prs[url] = { verdicts: [], conflictAt: null, handedOver: s.why, handedOverAt: handedAt, handedOverHead: s.head, handedReason: s.reason };
  answers.prs[url] = { state: 'OPEN', headRefOid: s.now, mergeStateStatus: 'CLEAN', statusCheckRollup: s.rollup };
  answers.api['repos/acme/widgets/pulls/' + s.n + '/files'] = [{ filename: 'a.txt' }];
  taskList.push({ id: s.id, ticket: 'T-' + s.id, title: s.id, state: 'waiting_on_you', by: 'Autopilot', pr: url, repo: r.d, worktree: r.d, base: 'main', owner: { terminal: 'gone-' + s.id }, history: [{ at: handedAt, type: 'moved', from: 'in_review', to: 'waiting_on_you', by: 'Autopilot', note: s.why }] });
}
fs.writeFileSync(path.join(dir, 'autopilot.json'), JSON.stringify({ [CH]: { on: false, only: null, day: handedAt.slice(0, 10), merged: 0, prs, notes: [] } }));
fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ [CH]: taskList }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const autopilot = await import('../autopilot.ts');
const tasks = await import('../tasks.ts');
const { writeAnswers } = await import('./helpers.ts');
const mainCi = await import('../main-ci.ts');

const stateOf = (id) => tasks.list(CH).find((t) => t.ticket === 'T-' + id).state;
const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'autopilot.json'), 'utf8'))[CH];
const run = (workflow, conclusion) => [{ databaseId: 1, workflowName: workflow, status: 'completed', conclusion, url: 'https://github.com/acme/widgets/actions/runs/1', headSha: 'c'.repeat(40), event: 'push', createdAt: '2026-12-28T09:00:00Z' }];

test('one pass moves back each hand-over whose reason ended, and leaves each whose reason still holds', async () => {
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ mainCiPollSeconds: 3600 }));
  const gh = { ...answers, runs: run('CI', 'success') };
  writeAnswers(ghDir, JSON.stringify(gh));
  await mainCi.check(CH, workdirs['main-green'], 'main');
  writeAnswers(ghDir, JSON.stringify({ ...answers, runs: run('CI', 'failure') }));
  await mainCi.check(CH, workdirs['main-red'], 'main');
  await autopilot.look(CH);
  for (const s of specs) assert.strictEqual(stateOf(s.id), s.stays ? 'waiting_on_you' : 'in_review', s.id);
  const after = saved().prs;
  for (const s of specs) assert.strictEqual(!!after[prUrl(s.n)].handedOver, s.stays, s.id + ' hand-over');
  const notes = saved().notes.map((n) => n.text);
  assert.ok(notes.some((n) => /^T-ci-new is back from Waiting on you: CI is running on bbbbbbb/.test(n)));
  assert.ok(notes.some((n) => /^T-ci-same-green is back from Waiting on you: CI is green on aaaaaaa, the same commit that failed/.test(n)));
  assert.ok(notes.some((n) => /^T-main-green is back from Waiting on you: main is green again\.$/.test(n)));
  assert.ok(notes.some((n) => /^T-left-scratch is back from Waiting on you: its Dev's checkout has no uncommitted change to a tracked file now\.$/.test(n)));
  assert.strictEqual(notes.length, 5);
});

test('a second pass changes nothing more, and the ones that held still hold', async () => {
  const before = saved().notes.length;
  await autopilot.look(CH);
  assert.strictEqual(saved().notes.length, before);
  for (const s of specs) assert.strictEqual(stateOf(s.id), s.stays ? 'waiting_on_you' : 'in_review', s.id);
});
