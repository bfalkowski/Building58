// A refused workflow push (494). GitHub refuses the room's App a push that creates or updates a workflow file.
// On 2026-11-25 the Dev's fix for ticket 435 sat committed and unpushed for about 4 hours, twice, and only the
// Dev's chat said why. The relay matches the refusal, Needs you says Push this as you, the stall clock stops,
// and the item clears and a jam is logged once the branch on GitHub reaches the commit.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-workflow-push-')));
process.env.RELAY_STATE_DIR = path.join(home, 'state');
process.env.RELAY_TICKET_STORE = 'local';
const ticketRepo = path.join(home, 'ticket-repo');
fs.mkdirSync(process.env.RELAY_STATE_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.RELAY_STATE_DIR, 'tickets.json'), JSON.stringify({ office: { next: 2, tickets: [{ id: 'T-1', title: 'Held by no task', body: '', status: 'ready', priority: 'normal', repo: ticketRepo, base: 'main', blockedBy: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] } }));
const wp = require('../workflow-push.ts');
const { listOf } = require('../needs-you-plan.ts');
const { summarize } = require('../office-hook.ts');

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const REFUSAL = "! [remote rejected] HEAD -> task/x (refusing to allow a GitHub App to create or update workflow `.github/workflows/exhibit.yml` without `workflows` permission)";
const PR = 'https://github.com/o/r/pull/12';

function rig(at = null) {
  const origin = path.join(home, 'origin-' + Math.random().toString(36).slice(2) + '.git'), dev = at || origin.replace('.git', '-dev');
  sh(home, 'init', '-q', '--bare', origin);
  sh(home, 'clone', '-q', origin, dev);
  sh(dev, 'checkout', '-q', '-b', 'task/x');
  fs.writeFileSync(path.join(dev, 'a.txt'), 'a\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'first');
  sh(dev, 'push', '-q', 'origin', 'task/x');
  fs.mkdirSync(path.join(dev, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dev, '.github', 'workflows', 'exhibit.yml'), 'name: exhibit\non: push\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'Fix the exhibit workflow');
  return { origin, dev, head: sh(dev, 'rev-parse', 'HEAD') };
}
const told = [], logged = [];
const there = (r) => ({ task: { id: 'k1', ticket: '435', pr: PR, title: 'Exhibit' }, terminal: { id: 'aaaaaaaaaaaa', sessionId: 'sess-1', cwd: r.dev } });
wp.use({ repos: () => [], taskOf: () => null, tell: (channel, item, text) => told.push({ item: item.task, text }), jam: (channel, jam) => logged.push(jam) });

test('the hook marks a refused push, in a failed command or a push that printed the refusal', () => {
  const failed = summarize({ hook_event_name: 'PostToolUseFailure', session_id: 's', tool_name: 'Bash', tool_input: { command: 'git push origin HEAD' }, error: 'Exit code 1\nremote: ' + REFUSAL });
  assert.strictEqual(failed.workflow_refused, true);
  const quiet = summarize({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'git push origin HEAD 2>&1 || true' }, tool_response: { stdout: REFUSAL, stderr: '' } });
  assert.strictEqual(quiet.workflow_refused, true);
  const read = summarize({ hook_event_name: 'PostToolUseFailure', session_id: 's', tool_name: 'Bash', tool_input: { command: 'grep -rn "refusing to allow" docs' }, error: 'Exit code 1\n' + REFUSAL });
  assert.strictEqual(read.workflow_refused, undefined, 'a command that only reads the words is not a refused push');
  const other = summarize({ hook_event_name: 'PostToolUseFailure', session_id: 's', tool_name: 'Bash', tool_input: { command: 'git push' }, error: 'Exit code 1\nremote: Permission denied' });
  assert.strictEqual(other.workflow_refused, undefined);
});

test('a failed Dev command with the refusal text makes a Push this as you item, and the task waits on the person', async () => {
  const r = rig(), at = there(r);
  const item = await wp.open('office', at);
  assert.strictEqual(item.branch, 'task/x');
  assert.strictEqual(item.commit, r.head);
  assert.deepStrictEqual(item.commits.map((c) => c.subject), ['Fix the exhibit workflow']);
  assert.strictEqual(item.files.length, 1);
  assert.strictEqual(item.files[0].file, '.github/workflows/exhibit.yml');
  assert.match(item.files[0].diff, /\+name: exhibit/);
  assert.strictEqual(item.command, 'git -C ' + r.dev + ' push origin task/x');
  assert.strictEqual(wp.reasonOf(item), 'waits on the person: push');

  const [it, ...rest] = listOf({ seats: [], tasks: [Object.assign({ id: 'k1', ticket: '435', title: 'Exhibit', state: 'building', pr: PR, prOpen: true, owner: null, workflowPush: item })] });
  assert.deepStrictEqual(rest, []);
  assert.strictEqual(it.kind, 'workflow-push');
  assert.match(it.line, /^Push this as you: 435 /);
  assert.ok(it.line.includes('task/x') && it.line.includes((r as any).command || item.command));
  assert.deepStrictEqual(it.commits, item.commits);
  assert.match(it.files[0].diff, /\+name: exhibit/);
  assert.strictEqual(wp.of('office', 'k1').branch, 'task/x');
  assert.strictEqual(wp.waits('office', 'k1'), true, 'the stall clock does not run');
  assert.strictEqual(wp.waits('office', 'other'), false);
  wp.drop('office', 'k1');
});

test('the item clears and a workflows-push jam is logged when the branch on GitHub reaches the commit', async () => {
  const r = rig(), at = there(r);
  told.length = 0; logged.length = 0;
  const item = await wp.open('office', at);
  await wp.check('office');
  assert.ok(wp.of('office', 'k1'), 'still open while the branch on GitHub is behind');
  assert.strictEqual(logged.length, 0);
  sh(r.dev, 'push', '-q', 'origin', 'task/x');
  await wp.check('office');
  assert.strictEqual(wp.of('office', 'k1'), null);
  assert.strictEqual(wp.waits('office', 'k1'), false);
  assert.strictEqual(told.length, 1);
  assert.match(told[0].text, /^Your commit is on GitHub, no reset/);
  assert.strictEqual(logged.length, 1);
  assert.strictEqual(logged[0].kind, 'workflows-push');
  assert.strictEqual(logged[0].by, 'the relay');
  assert.strictEqual(logged[0].since, item.since);
  assert.strictEqual(logged[0].ticket, '435');
  await wp.check('office');
  assert.strictEqual(logged.length, 1, 'logged once');
});

test('an open item is kept across a relay restart', async () => {
  const r = rig(), at = there(r);
  await wp.open('office', at);
  wp.reload();
  assert.strictEqual(wp.of('office', 'k1').branch, 'task/x');
  wp.drop('office', 'k1');
});

test('a task with an open item gets no stall hand-over, and Autopilot says it waits on the person', async () => {
  const plan = require('../autopilot-plan.ts');
  const idle = { devBusy: false, reviewing: false, waitsOnCi: false, waitsForDesk: false };
  assert.strictEqual(plan.stalls(Object.assign({ waitsOnPerson: false }, idle)), true);
  assert.strictEqual(plan.stalls(Object.assign({ waitsOnPerson: true }, idle)), false);
  assert.strictEqual(plan.stalls(Object.assign({ waitsOnPerson: false, bringBack: true }, idle)), false, 'main\'s bring-back also stops the stall');
  const r = rig();
  await wp.open('office', there(r));
  assert.strictEqual(wp.reasonFor('office', 'k1', 'The Dev is fixing what the last review found.'), 'waits on the person: push');
  assert.strictEqual(wp.reasonFor('office', 'zz', 'keeps its own'), 'keeps its own');
  wp.drop('office', 'k1');
});

test('a commit the Dev amends after the refusal refreshes the item, and the item clears once the new commit is on GitHub', async () => {
  const r = rig(), at = there(r);
  logged.length = 0;
  const item = await wp.open('office', at);
  assert.strictEqual(item.commit, r.head);
  fs.appendFileSync(path.join(r.dev, '.github', 'workflows', 'exhibit.yml'), 'jobs: {}\n');
  sh(r.dev, 'commit', '-qa', '--amend', '-m', 'Fix the exhibit workflow again');
  const amended = sh(r.dev, 'rev-parse', 'HEAD');
  await wp.check('office');
  const now = wp.of('office', 'k1');
  assert.strictEqual(now.commit, amended, 'the item follows the Dev\'s HEAD');
  assert.match(now.files[0].diff, /\+jobs: \{\}/);
  assert.strictEqual(now.since, item.since);
  sh(r.dev, 'push', '-q', 'origin', 'task/x');
  await wp.check('office');
  assert.strictEqual(wp.of('office', 'k1'), null);
  assert.strictEqual(logged.length, 1);
});

test('the Lead\'s look says the person pushes the workflow file, and what the task waits on', () => {
  const { lineOf, waitingOn } = require('../huddles.ts');
  const row = { who: 'Ada', ticket: '435', title: 'Exhibit', status: 'finished', taskState: 'building', pr: null, git: { branch: 'task/x', pushed: true, changed: 0, ahead: 1 }, waitingOn: null, lastSeconds: null, workflowPush: true };
  assert.strictEqual(waitingOn(row, {}).on, 'you: push the workflow file');
  assert.strictEqual(waitingOn(Object.assign({}, row, { workflowPush: false }), {}).on !== 'you: push the workflow file', true);
  row.waitingOn = waitingOn(row, {}).on;
  assert.match(lineOf(row), /1 unpushed \(GitHub refuses the App a workflow file, so the person pushes it\)/);
  assert.doesNotMatch(lineOf(Object.assign({}, row, { workflowPush: false })), /refuses the App/);
});

test('the hook and the relay match the same refusal text', () => {
  for (const said of [REFUSAL, 'remote: refusing to allow a GitHub App to create or update workflow `x.yml` without `workflows` permission']) {
    assert.strictEqual(wp.refusedIn(said), true);
    assert.strictEqual(summarize({ hook_event_name: 'PostToolUseFailure', session_id: 's', tool_name: 'Bash', tool_input: { command: 'git push' }, error: said }).workflow_refused, true);
  }
  assert.strictEqual(wp.refusedIn('remote: Permission denied'), false);
});

function offBranch(r) {
  sh(r.dev, 'checkout', '-q', '-b', 'task/x-workflow');
  sh(r.dev, 'checkout', '-q', 'task/x');
  sh(r.dev, 'reset', '-q', '--hard', 'HEAD~1');
  return sh(r.dev, 'rev-parse', 'task/x-workflow');
}
const mergedTask = (r) => ({ id: 'k1', ticket: '1414', pr: PR, title: 'Controls', state: 'in_review', branch: 'task/x', worktree: r.dev });

test('a workflow commit on the task\'s -workflow branch that GitHub lacks keeps the task open after its PR merges, and a task with none does not', async () => {
  const r = rig();
  const commit = offBranch(r);
  assert.strictEqual(sh(r.dev, 'rev-parse', '--abbrev-ref', 'HEAD'), 'task/x', 'the Dev is back on the task branch');
  assert.strictEqual(wp.waits('office', 'k1'), false);
  await wp.sweep('office', [mergedTask(r)]);
  assert.strictEqual(wp.waits('office', 'k1'), true, 'markDone in relay/autopilot.ts leaves the task open while this holds');
  const item = wp.of('office', 'k1');
  assert.strictEqual(item.branch, 'task/x-workflow');
  assert.strictEqual(item.commit, commit);
  assert.strictEqual(item.files[0].file, '.github/workflows/exhibit.yml');
  assert.strictEqual(item.command, 'git -C ' + r.dev + ' push origin task/x-workflow');
  assert.strictEqual(item.terminal, null);
  const [it] = listOf({ seats: [], tasks: [{ id: 'k1', ticket: '1414', title: 'Controls', state: 'in_review', pr: PR, prOpen: false, prMerged: true, owner: null, workflowPush: item }] });
  assert.strictEqual(it.kind, 'workflow-push', 'a merged PR does not turn it into Move its task to Done');
  assert.match(it.line, /task and its ticket stay open/);
  sh(r.dev, 'push', '-q', 'origin', 'task/x-workflow');
  await wp.check('office');
  assert.strictEqual(wp.waits('office', 'k1'), false, 'it clears when GitHub has the commit');

  const none = rig();
  sh(none.dev, 'push', '-q', 'origin', 'task/x');
  await wp.sweep('office', [mergedTask(none)]);
  assert.strictEqual(wp.waits('office', 'k1'), false, 'control: no workflow commit off GitHub, the task closes as today');
  const [plain] = listOf({ seats: [], tasks: [{ id: 'k1', ticket: '1414', title: 'Controls', state: 'in_review', pr: PR, prOpen: false, prMerged: true, owner: null, workflowPush: null }] });
  assert.strictEqual(plain.kind, 'merged');
});

test('a task whose base is not main lists only its own commits when the branch is not on GitHub', async () => {
  const origin = path.join(home, 'origin-base.git'), dev = path.join(home, 'dev-base');
  sh(home, 'init', '-q', '--bare', origin);
  sh(home, 'clone', '-q', origin, dev);
  sh(dev, 'checkout', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dev, 'a.txt'), 'a\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'on main');
  sh(dev, 'push', '-q', 'origin', 'main');
  sh(dev, 'checkout', '-q', '-b', 'release');
  fs.writeFileSync(path.join(dev, 'b.txt'), 'b\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'on release only');
  sh(dev, 'push', '-q', 'origin', 'release');
  sh(dev, 'checkout', '-q', '-b', 'task/y');
  fs.mkdirSync(path.join(dev, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dev, '.github', 'workflows', 'exhibit.yml'), 'name: exhibit\non: push\n');
  sh(dev, 'add', '.'); sh(dev, 'commit', '-qm', 'Task workflow change');
  const terminal = { id: 'bbbbbbbbbbbb', sessionId: 'sess-2', cwd: dev };
  const item = await wp.open('office', { task: { id: 'k2', ticket: '915', pr: PR, title: 'Base', base: 'release' }, terminal });
  assert.deepStrictEqual(item.commits.map((c) => c.subject), ['Task workflow change']);
  assert.strictEqual(item.base, 'release');
  assert.deepStrictEqual(item.files.map((f) => f.file), ['.github/workflows/exhibit.yml']);
  wp.drop('office', 'k2');
  const main = await wp.open('office', { task: { id: 'k3', ticket: '916', pr: PR, title: 'No base' }, terminal });
  assert.deepStrictEqual(main.commits.map((c) => c.subject), ['Task workflow change', 'on release only'], 'without a base the range starts at main');
  wp.drop('office', 'k3');
});

test('a workflow commit on a local branch of a done task, or of no task, gets one Needs you item that clears when GitHub has it, and a branch GitHub has gets none', async () => {
  const r = rig();
  offBranch(r);
  sh(r.dev, 'checkout', '-q', '-b', 'task/old', 'task/x-workflow');
  sh(r.dev, 'branch', 'task/lost', 'task/x-workflow');
  sh(r.dev, 'checkout', '-q', 'task/x');
  const doneTask = { id: 'd1', ticket: '1', title: 'Old', state: 'done', branch: 'task/old', repo: r.dev, worktree: path.join(home, 'gone') };
  const live = { id: 'd2', ticket: '2', title: 'Live', state: 'building', branch: 'task/x', repo: r.dev, worktree: r.dev };
  await wp.sweepBranches('office', [doneTask, live]);
  const strays = wp.strays('office');
  assert.deepStrictEqual(strays.map((s) => s.branch).sort(), ['task/lost', 'task/old'], 'the done task branch and the branch of no task, one item each, and not the -workflow branch of the open task');
  assert.strictEqual(wp.waits('office', 'd1'), false, 'a stray item does not hold a task');
  const stray = strays.find((s) => s.branch === 'task/lost');
  assert.strictEqual(stray.command, 'git -C ' + r.dev + ' push origin task/lost');
  assert.strictEqual(stray.files[0].file, '.github/workflows/exhibit.yml');
  await wp.sweepBranches('office', [doneTask, live]);
  assert.strictEqual(wp.strays('office').length, 2, 'a second scan adds no second item');
  const [it] = listOf({ seats: [], tasks: [], strays: [stray] });
  assert.strictEqual(it.kind, 'workflow-push');
  assert.match(it.line, /task\/lost/);
  assert.match(it.line, /push origin task\/lost/);
  sh(r.dev, 'push', '-q', 'origin', 'task/lost');
  await wp.check('office');
  assert.strictEqual(wp.strays('office').length, 0, 'the items clear when GitHub has the commit, also the one of another branch with the same commit');
  assert.strictEqual(wp.strays('office').length, 0);
  sh(r.dev, 'checkout', '-q', '-b', 'task/gone', 'task/x-workflow');
  fs.writeFileSync(path.join(r.dev, '.github', 'workflows', 'exhibit.yml'), 'name: exhibit2\non: push\n');
  sh(r.dev, 'commit', '-qam', 'Another workflow change');
  sh(r.dev, 'checkout', '-q', 'task/x');
  await wp.sweepBranches('office', [doneTask, live]);
  assert.deepStrictEqual(wp.strays('office').map((s) => s.branch), ['task/gone']);
  sh(r.dev, 'branch', '-D', 'task/gone');
  await wp.check('office');
  assert.strictEqual(wp.strays('office').length, 0, 'an item clears when its local branch is gone');
  await wp.sweepBranches('office', [doneTask, live]);
  assert.strictEqual(wp.strays('office').length, 0, 'control: branches GitHub has get no item');
});

test('the branches with a workflow commit no remote has are found with a few git calls, and a branch with another unpushed commit is not one (the load of 2026-12-28)', async () => {
  const r = rig();
  offBranch(r);
  sh(r.dev, 'branch', 'task/lost', 'task/x-workflow');
  sh(r.dev, 'checkout', '-q', '-b', 'task/plain', 'task/x');
  fs.writeFileSync(path.join(r.dev, 'plain.txt'), 'not a workflow\n');
  sh(r.dev, 'add', 'plain.txt');
  sh(r.dev, 'commit', '-qm', 'A commit GitHub lacks that changes no workflow');
  for (let i = 0; i < 40; i++) sh(r.dev, 'branch', 'task/many-' + i, 'task/x');
  sh(r.dev, 'checkout', '-q', 'task/x');
  const found = await wp.branchesWithWorkflow(r.dev);
  assert.ok(found.includes('task/lost') && found.includes('task/x-workflow'), 'each branch that holds the workflow commit is found');
  assert.ok(!found.includes('task/plain'), 'control: an unpushed commit that changes no workflow file does not count');
  assert.ok(!found.some((b) => b.startsWith('task/many-')), 'control: a branch with nothing GitHub lacks does not count');
});

test('a repo no task holds, but a ticket or the room knows, is scanned too, and a repo the room does not know is not', async () => {
  const r = rig(), other = rig();
  sh(r.dev, 'checkout', '-q', '-b', 'task/orphan');
  sh(other.dev, 'checkout', '-q', '-b', 'task/unknown');
  const before = wp.strays('office').length;
  await wp.sweepBranches('office', []);
  assert.strictEqual(wp.strays('office').length, before, 'control: with no repo known, no item');
  wp.use({ repos: () => [r.dev] });
  await wp.sweepBranches('office', []);
  const found = wp.strays('office').filter((s: any) => s.cwd === r.dev);
  assert.deepStrictEqual(found.map((s: any) => s.branch).sort(), ['task/orphan', 'task/x']);
  assert.strictEqual(wp.strays('office').filter((s: any) => s.cwd === other.dev).length, 0, 'a repo the room does not know gets no item');
  wp.use({ repos: () => [] });
});

test('without an override, the repos are those of tasks, of every ticket and the room\'s own, and the sweep scans a repo only a ticket names', async () => {
  const { mainCheckout } = require('../tasks.ts');
  const own = await mainCheckout(path.join(import.meta.dirname, '..', '..'));
  const r = rig(ticketRepo);
  sh(r.dev, 'checkout', '-q', '-b', 'task/ticket-only');
  wp.use({ repos: null });
  try {
    const quiet = await wp.knownRepos('office', [{ repo: '/elsewhere/task-repo' }]);
    assert.deepStrictEqual([...quiet].sort(), ['/elsewhere/task-repo', ticketRepo].sort(), 'a relay with its state under the temp folder does not scan the repo it came from');
    process.env.RELAY_SCAN_OWN_REPO = '1';
    const known = await wp.knownRepos('office', [{ repo: '/elsewhere/task-repo' }]);
    assert.deepStrictEqual([...known].sort(), ['/elsewhere/task-repo', own, ticketRepo].sort(), 'unless the test asks for it');
    await wp.sweepBranches('office', [], known.filter((x) => x === ticketRepo));
    assert.deepStrictEqual(wp.strays('office').filter((s: any) => s.cwd === ticketRepo).map((s: any) => s.branch).sort(), ['task/ticket-only', 'task/x']);
  } finally { delete process.env.RELAY_SCAN_OWN_REPO; wp.use({ repos: () => [] }); }
});
