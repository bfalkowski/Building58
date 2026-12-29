// Settled blockers (relay/blockers.ts): a follow-up part in Triage is approved by itself when its blocker is done and not
// when it is open, a rejected blocker is settled, and the idle line names the rule that leaves a follow-up part out.
import test from 'node:test';
import assert from 'node:assert';
import { settled, unsettled, startNote, isFollowUpPart } from '../blockers.ts';
import { refusal, eligible, leftOut } from '../auto-approve.ts';

const NOBODY = { logins: [], standing: [] };
const tk = (id, extra?) => Object.assign({ id, title: 'A job', body: 'Do it.', status: 'triage', kind: 'bug', createdBy: 'PM', blockedBy: [] }, extra);

test('a blocker that is done, on main or rejected is settled, and an open or missing one is not', () => {
  for (const status of ['done', 'rejected']) assert.strictEqual(settled({ status }), true, status);
  assert.strictEqual(settled({ status: 'started', codeOnMain: true }), true);
  for (const status of ['triage', 'ready', 'parked', 'started']) assert.strictEqual(settled({ status }), false, status);
  const all = [tk('1', { status: 'done' }), tk('2', { status: 'rejected' }), tk('3', { status: 'ready' })];
  assert.deepStrictEqual(unsettled(tk('9', { blockedBy: ['1', '2', '3', '77'] }), all), ['3', '77']);
});

test('a ticket blocked by a rejected ticket gets a note that says so, and one blocked by an open ticket gets none', () => {
  const all = [tk('1', { status: 'rejected' }), tk('2', { status: 'ready' }), tk('3', { status: 'done' })];
  assert.match(startNote(tk('9', { blockedBy: ['1'] }), all), /^Blocked by 1, which was rejected or set aside, so it counts as settled and 9 started without it\.$/);
  assert.match(startNote(tk('9', { blockedBy: ['1', '3'] }), all), /by 1,/);
  assert.strictEqual(startNote(tk('9', { blockedBy: ['2'] }), all), null);
  assert.strictEqual(startNote(tk('9', { blockedBy: ['3'] }), all), null);
});

test('a follow-up part is approved by itself when its blocker is done, and not while the blocker is open', () => {
  const all = [tk('1', { status: 'done' }), tk('2', { status: 'started' }), tk('3', { status: 'rejected' })];
  const part = (id, blocker) => tk(id, { title: 'Part 2 of 7: the rows'.replace('Part', '1941 part'), blockedBy: [blocker], createdBy: 'PM' });
  const done = part('10', '1'), open = part('11', '2'), dropped = part('12', '3'), gone = part('13', '99');
  const opts = { ...NOBODY, all };
  assert.strictEqual(refusal(done, opts), null);
  assert.match(refusal(open, opts), /follow-up part and waits for 2/);
  assert.strictEqual(refusal(dropped, opts), null);
  assert.match(refusal(gone, opts), /waits for 99/);
  assert.deepStrictEqual(eligible([...all, done, open, dropped, gone], NOBODY).map((t) => t.id).sort(), ['10', '12']);
  assert.strictEqual(isFollowUpPart(tk('1', { title: 'A job' })), false);
  assert.strictEqual(refusal(tk('14', { blockedBy: ['2'] }), opts), null, 'a ticket that is not a follow-up part is not held by an open blocker');
});

test('leftOut names each follow-up part whose blockers are settled and that a rule still leaves in Triage', () => {
  const all = [tk('1', { status: 'done' }), tk('2', { status: 'started' })];
  const part = (id, blocker, extra?) => tk(id, { title: 'x part 2: rows', blockedBy: [blocker], ...extra });
  const out = leftOut([...all, part('10', '1', { body: 'Change the settings page.' }), part('11', '1'), part('12', '2'), part('13', '1', { kind: 'feature' })], NOBODY);
  assert.deepStrictEqual(out.map(([id]) => id), ['10', '13']);
  assert.match(out[0][1], /names settings/);
  assert.match(out[1][1], /kind feature/);
});
