// The red-main rule (article 5): while main is red, a session's ticket of kind jam or flaky that names a test or test file
// failing in the newest red run goes to Ready, approved, with a note, and Autopilot starts it first. Any other ticket from a
// session, and any ticket filed while main is green, goes to Triage. Pure part on made-up data, then through a real relay with
// a fake `claude` and a fake `gh`. On a loaded machine the relay reads the red and files its own fix ticket before the session files its
// jam, and then that ticket is the one fix that starts, so the test counts the jam, the flaky ticket and the relay's own together.
// Triage is filled on disk before the relay starts: 97 tickets filed by HTTP are 97 rounds of saves and git runs in a row, so the
// test's time would grow with a slow disk.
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
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-'))), repo = makeRepo(home), at = '2026-11-20T09:00:00.000Z';
  const waiting = Array.from({ length: 97 }, (_, i) => ({ id: 'T-' + (i + 1), title: 'Filler ' + (i + 1), body: 'Look.', priority: 'normal', rank: i + 1, repo, base: 'main', kind: 'bug', status: 'triage', createdBy: 'Session filler', createdAt: at, updatedAt: at, blockedBy: [] }));
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  fs.writeFileSync(path.join(home, '.office-world', 'tickets.json'), JSON.stringify({ t: { next: 98, tickets: waiting } }));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1', RELAY_AUTOPILOT_AT_ONCE: '3', RELAY_WIP_LIMIT: '8' }, home);
  t.after(async () => { try { await R.stop(); } finally { removeDir(home); removeDir(ghDir); } });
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
  const full = await R.call('POST', '/tickets', { title: 'One too many', body: 'Look.', repo, priority: 'normal', kind: 'bug' }, token);
  assert.deepStrictEqual([full.status, full.body.error], [429, 'triage_full'], 'Triage holds 100');
  const flaky = await filed({ title: 'Coffee flake', body: 'coffee.test.js hangs.', kind: 'flaky' });
  assert.deepStrictEqual([flaky.status, flaky.approvedBy], ['ready', 'you'], 'flaky, by the test file, though Triage is full');

  const jam = await filed({ title: 'Coffee jam', body: 'The test "' + TEST + '" fails.', kind: 'jam' });
  assert.deepStrictEqual([jam.status, jam.approvedBy, jam.createdBy === 'you'], ['ready', 'you', false]);
  assert.strictEqual((await get(jam.id)).notes[0].text, 'Approved by the red-main rule: it names ' + TEST + ', failing on main in ' + RUN + '.');
  const fixIds = async () => (await R.call('GET', '/tickets')).body.tickets.filter((x) => x.id === jam.id || x.id === flaky.id || String(x.body).startsWith('Filed by the red-main rule.')).map((x) => x.id);
  const building = async () => { const ids = await fixIds(); return (await taskTickets()).filter((x) => ids.includes(x)); };
  await until(async () => (await building()).length > 0, 'a fix to start');
  await until(async () => (await taskTickets()).includes(next.id), 'Next work to start too: a red main does not stop starts (ticket 2027)');
  assert.strictEqual((await building()).length, 1, 'one fix starts, and no other fix jumps the queue: the relay files its own when it reads the red before the session files its jam, and then that one is the fix');
  assert.ok(!(await taskTickets()).includes(other.id), 'Triage stays');
});
