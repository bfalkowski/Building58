// A Dev's first gh pr create waits for a code-review call after its last own commit (relay/pr-gate.ts), run as the real
// PreToolUse command in a real git checkout, and the Dev's session settings hold it and a person's global hooks stay.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as gate from '../pr-gate.ts';

const SKILL = 'mattpocock-skills:code-review';
const T0 = Date.parse('2026-12-07T10:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();
const call = (min) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'tool_use', id: 's' + min, name: 'Skill', input: { skill: SKILL } }] } });
const create = (min, id) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'gh pr create --fill' } }] } });
const answered = (min, id, content, is_error = false) => JSON.stringify({ type: 'user', timestamp: at(min), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
const rev = (min) => [call(min), tool(min + 0.5, 'a' + min), tool(min + 1, 'b' + min, 'Bash'), tool(min + 1.5, 'c' + min), JSON.stringify({ type: 'assistant', timestamp: at(min + 2), message: { role: 'assistant', content: [{ type: 'text', text: 'No findings.' }] } })].join('\n');
const LINK = 'https://github.com/acme/app/pull/7';

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-gate-'));
  const git = (when, ...a) => execFileSync('git', a, { cwd: dir, env: Object.assign({}, process.env, { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }), stdio: 'pipe' });
  git(at(-60), 'init', '-q', '-b', 'main');
  git(at(-60), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
  git(at(-60), 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const commit = (min) => git(at(min), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'work ' + min);
  return { dir, commit };
}

function run(dir, transcript, command = 'gh pr create --fill --body-file .pr-body.md') {
  const file = path.join(dir, 'transcript.jsonl');
  fs.writeFileSync(file, transcript);
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, transcript_path: file, cwd: dir });
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'pr-gate.ts')], { input, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, 'it always exits 0: ' + r.stderr);
  return r.stdout;
}
const refused = (out) => { const o = JSON.parse(out).hookSpecificOutput; assert.strictEqual(o.permissionDecision, 'deny'); return o.permissionDecisionReason; };

test('the first gh pr create is refused with no review after the last commit, and allowed with one', () => {
  const { dir, commit } = repo();
  commit(0);
  const reason = refused(run(dir, ''));
  assert.ok(!reason.includes('\n'), 'one line');
  assert.ok(reason.includes('/' + SKILL) && reason.includes('gh pr create'), reason);
  assert.strictEqual(run(dir, rev(5)), '', 'a review after the commit lets it through');
  assert.strictEqual(run(dir, call(-5)).length > 0, true, 'a review before the commit does not count');
});

test('a later commit after the review makes the next first gh pr create wait again', () => {
  const { dir, commit } = repo();
  commit(0);
  assert.strictEqual(run(dir, rev(5)), '');
  commit(10);
  const tried = [rev(5), create(8, 'c8'), answered(9, 'c8', 'Run /' + SKILL + ' first', true)].join('\n');
  refused(run(dir, tried));
  assert.strictEqual(run(dir, [tried, rev(12)].join('\n')), '');
});

test('one fix round after a counted review is free: review, fix commit, gh pr create passes; no review at all keeps the old message', () => {
  const { dir, commit } = repo();
  commit(0);
  const first = [create(1, 'c1'), answered(2, 'c1', 'Run /' + SKILL + ' on your diff, fix what it finds, then run gh pr create again.', true)].join('\n');
  assert.strictEqual(refused(run(dir, first)), gate.REASON, 'no review at all: the old message');
  commit(10);
  assert.strictEqual(run(dir, [first, rev(5)].join('\n')), '', 'review, then a fix commit: allowed');
  const second = [first, rev(5), create(11, 'c2'), answered(12, 'c2', gate.AFTER_FIRST, true)].join('\n');
  commit(15);
  const reason = refused(run(dir, second));
  assert.ok(reason.startsWith(gate.AFTER_FIRST), reason);
  assert.ok(reason.includes(new Date(T0 + 15 * 60000).toISOString()) && reason.includes(new Date(T0 + 5 * 60000).toISOString()), 'it names the commit and the review time');
  assert.ok(!reason.includes('\n'), 'one line');
  assert.notStrictEqual(reason, gate.REASON);
  assert.strictEqual(run(dir, [second, rev(20)].join('\n')), '', 'a new review after the refusal passes');
});

test('a review that is only a call, before a later commit, is not free', () => {
  const { dir, commit } = repo();
  commit(10);
  assert.strictEqual(refused(run(dir, call(5))), gate.REASON);
});

test('deniedBy sees a second refusal after a counted review, and not a first, or one with no review', () => {
  const r1 = [create(1, 'c1'), answered(2, 'c1', gate.REASON, true)].join('\n');
  const r2 = [create(11, 'c2'), answered(12, 'c2', gate.AFTER_FIRST + ' (x)', true)].join('\n');
  assert.strictEqual(gate.deniedBy([r1, rev(5), r2].join('\n'), 0).at, T0 + 12 * 60000);
  assert.strictEqual(gate.deniedBy([r1, rev(5)].join('\n'), 0), null, 'one refusal');
  const r3 = [create(3, 'c3'), answered(4, 'c3', gate.REASON, true)].join('\n');
  assert.strictEqual(gate.deniedBy([r1, r3].join('\n'), 0), null, 'no review before them');
  assert.strictEqual(gate.deniedBy([r1, rev(5), r2].join('\n'), T0 + 20 * 60000), null, 'the Dev has moved on since');
  const other = [create(13, 'c4'), answered(14, 'c4', 'Something else failed', true)].join('\n');
  assert.strictEqual(gate.deniedBy([r1, rev(5), other].join('\n'), 0), null, 'a refusal that is not ours');
});

test('a PR already open is not touched, and a refused create is not an open PR', () => {
  const { dir, commit } = repo();
  commit(0);
  const opened = [create(1, 'c1'), answered(2, 'c1', 'Creating pull request\n' + LINK + '\n')].join('\n');
  assert.strictEqual(run(dir, opened), '');
  commit(10);
  assert.strictEqual(run(dir, opened), '', 'a later commit does not hold a second gh pr create');
  const denied = [create(1, 'c1'), answered(2, 'c1', 'Run /' + SKILL + ' first', true)].join('\n');
  refused(run(dir, denied));
});

test('other commands, missing data and a checkout git cannot read let it through', () => {
  const { dir, commit } = repo();
  commit(0);
  assert.strictEqual(run(dir, '', 'git push && gh pr view'), '');
  assert.strictEqual(run(dir, '', 'echo "gh pr create"'), '');
  const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'pr-gate.ts')], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-gate-bare-'));
  assert.strictEqual(run(bare, ''), '');
  assert.strictEqual(gate.answer(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'gh pr create' }, transcript_path: '/no/such/file', cwd: dir })), '');
});

test('a Dev\'s settings hold the gate beside a global hook, and the gate is a sync command', () => {
  const merged = gate.merge({ PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'x', async: true }] }], Stop: [] });
  assert.strictEqual(merged.PreToolUse.length, 2);
  assert.deepStrictEqual(merged.Stop, []);
  const own = merged.PreToolUse[1];
  assert.strictEqual(own.matcher, 'Bash');
  assert.strictEqual(own.hooks[0].async, undefined);
  assert.ok(own.hooks[0].timeout <= 3);
  assert.ok(own.hooks[0].command.includes('pr-gate.ts'));
  assert.strictEqual(gate.merge(undefined).PreToolUse.length, 1);
});

const tool = (min, id, name = 'Read') => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } });
const said = (min, text) => JSON.stringify({ type: 'assistant', timestamp: at(min), message: { role: 'assistant', content: [{ type: 'text', text }] } });
const at4s = (min, sec) => new Date(T0 + min * 60000 + sec * 1000).toISOString();
const callAt = (iso) => JSON.stringify({ type: 'assistant', timestamp: iso, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'sk', name: 'Skill', input: { skill: SKILL } }] } });
const editAt = (iso) => JSON.stringify({ type: 'assistant', timestamp: iso, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'ed', name: 'Bash', input: { command: 'sed -i s/none/code-review/ .pr-body.md && git push && gh pr create' } }] } });

test('a skill call followed at once by an edit of the body is no review, and a call followed by review work is', () => {
  const { dir, commit } = repo();
  commit(0);
  const faked = [callAt(at4s(5, 0)), editAt(at4s(5, 4))].join('\n');
  const reason = refused(run(dir, faked));
  assert.strictEqual(reason, gate.NO_WORK);
  assert.ok(reason.includes('Skills run'), 'it tells the Dev not to edit the Skills run line');
  assert.ok(!reason.includes('\n'), 'one line');
  const real = [call(5), tool(5.5, 'r1'), tool(6, 'r2', 'Bash'), tool(7, 'r3'), said(8, 'No findings. The diff reads clean.')].join('\n');
  assert.strictEqual(run(dir, real), '', 'a call with reads, a command and a finding passes');
  assert.strictEqual(run(dir, [call(5), tool(5.1, 'r1'), tool(5.2, 'r2'), said(5.4, 'No findings.')].join('\n')), '', 'a quick review of a small diff passes');
  refused(run(dir, [call(5), tool(5.1, 'r1'), said(5.2, 'No findings.'), create(5.3, 'c9')].join('\n')));
  refused(run(dir, [call(5), said(5.1, 'No findings.'), tool(5.2, 'r1'), tool(5.3, 'r2')].join('\n')));
  refused(run(dir, [call(5), tool(5.1, 'r1', 'ToolSearch'), tool(5.2, 'r2', 'Skill'), said(5.3, 'No findings.')].join('\n')));
  refused(run(dir, [call(5), said(8, 'No findings.')].join('\n')));
  refused(run(dir, [call(5), tool(5.5, 'r1'), tool(6, 'r2'), tool(7, 'r3')].join('\n')));
});

test('2355: heldNoReview names the hold\'s own line when the Dev was held and has no counted review, and is null otherwise', () => {
  const noWork = [call(1), create(2, 'c1'), answered(3, 'c1', gate.NO_WORK, true)].join('\n');
  const held = gate.heldNoReview(noWork, 0);
  assert.strictEqual(held.text, gate.NO_WORK);
  assert.strictEqual(gate.heldNoReview([create(2, 'c1'), answered(3, 'c1', gate.REASON, true)].join('\n'), 0).text, gate.REASON);
  assert.strictEqual(gate.heldNoReview([rev(0), create(6, 'c1'), answered(7, 'c1', gate.AFTER_FIRST + ' (x)', true)].join('\n'), 0), null, 'a counted review exists: not "did no review"');
  assert.strictEqual(gate.heldNoReview([create(2, 'c1'), answered(3, 'c1', 'Something else failed', true)].join('\n'), 0), null, 'a refusal that is not ours');
  assert.strictEqual(gate.heldNoReview(noWork, T0 + 20 * 60000), null, 'the Dev has moved on since');
  assert.strictEqual(gate.heldNoReview('', 0), null);
});
