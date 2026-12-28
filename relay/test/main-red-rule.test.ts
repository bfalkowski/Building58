// The red-main rule (article 5): while main is red, a session's ticket of kind jam or flaky that names a test or test file
// failing in the newest red run goes to Ready, approved, with a note, and Autopilot starts it first. Any other ticket from a
// session, and any ticket filed while main is green, goes to Triage. Pure part on made-up data, then through a real relay with
// a fake `claude` and a fake `gh`.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
process.env.RELAY_MAIN_CI_POLL_SECONDS = '0';
const { relay, makeRepo, removeDir, until, writeAnswers, sessionToken } = await import('./helpers.ts');
const plan = await import('../main-red-plan.ts');

const RUN = 'https://github.com/acme/widgets/actions/runs/42';
const TEST = 'the first coffee after the swap compiles no shader';
const OTHER = 'the fourth tea after the swap boils over';
const run = (o?) => Object.assign({ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/acme/widgets/actions/runs/1', headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-11-20T10:00:00Z' }, o);
const FAILED = run({ databaseId: 42, conclusion: 'failure', url: RUN, headSha: 'b'.repeat(40), createdAt: '2026-11-20T11:00:00Z' });
const LOG = '✖ ' + TEST + ' (30001.2ms)\n    at relay/test/browser/coffee.test.js:40:3\n';
const red = { tests: { names: [TEST], files: ['coffee.test.js'] }, url: RUN };

test('a jam or flaky ticket that names a failing test or its file is named by the red, and no other ticket is', () => {
  assert.strictEqual(plan.namedBy({ kind: 'jam', title: 'Fix', body: 'The test "' + TEST + '" fails.' }, red), TEST);
  assert.strictEqual(plan.namedBy({ kind: 'flaky', title: 'coffee.test.js hangs', body: '' }, red), 'coffee.test.js');
  assert.strictEqual(plan.namedBy({ kind: 'jam', title: 'Fix', body: 'The test "' + OTHER + '" fails.' }, red), null, 'another test');
  assert.strictEqual(plan.namedBy({ kind: 'bug', title: TEST, body: '' }, red), null, 'another kind');
  assert.strictEqual(plan.namedBy({ title: TEST, body: '' }, red), null, 'no kind');
  assert.strictEqual(plan.namedBy({ kind: 'jam', title: 'See ' + RUN, body: '' }, red), null, 'the run alone is not a test');
  assert.strictEqual(plan.approval(TEST, RUN), 'Approved by the red-main rule: it names ' + TEST + ', failing on main in ' + RUN + '.');
});

test('in a red room a jam naming a failing test is Ready, approved, noted and started first; the others wait in Triage', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-red-rule-'));
  const answers = { runs: [run()], logs: {} };
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  answer({});
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1', RELAY_AUTOPILOT_AT_ONCE: '3', RELAY_WIP_LIMIT: '8' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return { 'X-Office-Token': sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const filed = async (extra) => { const r = await R.call('POST', '/tickets', Object.assign({ body: 'Why.', repo, priority: 'normal' }, extra), token); assert.strictEqual(r.status, 201, JSON.stringify(r.body)); return r.body.ticket; };
  const get = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const taskTickets = async () => (await R.call('GET', '/tasks')).body.tasks.map((x) => x.ticket);
  const next = (await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo })).body.ticket;
  assert.strictEqual((await R.call('POST', '/tickets', { title: 'Flaky test', body: 'Do it.', repo, kind: 'flaky' })).status, 201);

  const green = await filed({ title: 'Coffee jam while green', body: 'The test "' + TEST + '" fails.', kind: 'jam' });
  assert.strictEqual(green.status, 'triage', 'main is green');
  assert.notStrictEqual(green.approvedBy, 'you');

  answer({ runs: [FAILED, run()], logs: { 42: LOG } });
  assert.strictEqual((await R.call('POST', '/settings', { values: { autopilotApproveTriage: false } })).status, 200);
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  await until(async () => (await R.call('GET', '/needs-you')).body.items.some((i) => i.kind === 'main' || i.kind === 'main-fix'), 'the relay to know the red run');

  const other = await filed({ title: 'Tea jam', body: 'The test "' + OTHER + '" fails.', kind: 'jam' });
  assert.strictEqual(other.status, 'triage', 'a test the run did not fail');
  const bug = await filed({ title: 'Coffee bug', body: 'The test "' + TEST + '" fails.', kind: 'bug' });
  assert.strictEqual(bug.status, 'triage', 'a kind the rule does not cover');
  for (let n = 1; n <= 97; n++) await filed({ title: 'Filler ' + n, body: 'Look.', kind: 'bug' });
  const full = await R.call('POST', '/tickets', { title: 'One too many', body: 'Look.', repo, priority: 'normal', kind: 'bug' }, token);
  assert.deepStrictEqual([full.status, full.body.error], [429, 'triage_full'], 'Triage holds 100');
  const flaky = await filed({ title: 'Coffee flake', body: 'coffee.test.js hangs.', kind: 'flaky' });
  assert.deepStrictEqual([flaky.status, flaky.approvedBy], ['ready', 'you'], 'flaky, by the test file, though Triage is full');

  const jam = await filed({ title: 'Coffee jam', body: 'The test "' + TEST + '" fails.', kind: 'jam' });
  assert.deepStrictEqual([jam.status, jam.approvedBy, jam.createdBy === 'you'], ['ready', 'you', false]);
  assert.strictEqual((await get(jam.id)).notes[0].text, 'Approved by the red-main rule: it names ' + TEST + ', failing on main in ' + RUN + '.');
  await until(async () => (await taskTickets()).some((x) => x === jam.id || x === flaky.id), 'a fix to start');
  assert.deepStrictEqual((await taskTickets()).filter((x) => x === jam.id || x === flaky.id).length, 1, 'one fix starts, and the other fix does not jump the queue');
  assert.ok((await taskTickets()).includes(next.id), 'Next work started too: a red main does not stop starts (ticket 2027)');
  assert.ok(!(await taskTickets()).includes(other.id), 'Triage stays');
});
