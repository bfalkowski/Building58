// A red main whose matching ticket cannot start (ticket 2060): the relay files its own fix ticket and starts it with every slot
// full, it reads the failing file from "# file (time, FAIL)" lines and skips files under /tmp, a refused rerun is a high Needs you
// item with the command, and a red with no fix task for 30 minutes is on Needs you too. Pure parts on made-up data, then through a
// real relay with a fake `gh`.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
process.env.RELAY_MAIN_CI_POLL_SECONDS = '0';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, removeDir, until, writeAnswers } = require('./helpers.ts');
const plan = require('../main-red-plan.ts');
const flake = require('../flake-plan.ts');
const autopilot = require('../autopilot-plan.ts');

const RUN = 'https://github.com/acme/widgets/actions/runs/52184627775';
const NOW = Date.parse('2026-12-28T00:00:00Z');
const red = { url: RUN, workflow: 'CI', at: '2026-12-27T23:00:00Z', repo: '/r', branch: 'main', tests: { names: [], files: ['host-handoff.test.ts'] } };
const ready = (id, extra?) => Object.assign({ id, status: 'ready', kind: 'flaky', repo: '/r', createdBy: 'you', approvedBy: 'you', title: 'Ticket ' + id, body: '', priority: 'high' }, extra);
const held = ready('1955', { title: 'host-handoff.test.ts is flaky', proposal: { kind: 'part-of', ticket: '1899' } });
const startable = (all) => (t) => autopilot.canStart(t, all, NOW);

test('a log with "# file (time, FAIL)" names that file, and a file under /tmp is skipped', () => {
  const log = ['# host-handoff.test.ts (11s, FAIL)', '# chat.test.ts (9s, ok)', '# /tmp/office-test-controls-1/bad.test.ts (0s, FAIL)', '# 2 test files, 1 failed: host-handoff.test.ts'].join('\n');
  assert.deepStrictEqual(flake.testsOf(log).files, ['host-handoff.test.ts']);
  assert.deepStrictEqual(flake.testsOf('# /tmp/x/bad.test.ts (0s, FAIL)').files, [], 'only the bad file: nothing is named');
});

test('a ticket held back by a proposal is not the fix: the relay files its own, and a startable one is the fix', () => {
  assert.strictEqual(plan.fixOf([held], red), held, 'with no way to tell, the old rule holds');
  assert.strictEqual(plan.fixOf([held], red, startable([held])), null);
  const free = ready('1956', { title: 'host-handoff.test.ts is flaky' });
  assert.strictEqual(plan.fixOf([held, free], red, startable([held, free])), free, 'a startable ticket is the fix, so no second one is filed');
  assert.strictEqual(plan.fixOf([ready('7', { status: 'triage', approvedBy: null, title: 'host-handoff.test.ts' })], red, startable([])), null, 'Triage cannot start');
});

test('the new fix ticket has its own title, starts with every slot full, and no proposal or hold applies to it', () => {
  const f = plan.filing(Object.assign({}, red, { replaces: '1955' }), false);
  assert.match(f.title, /52184627775/);
  assert.match(f.text, /^Filed by the red-main rule\./);
  const made = ready('2061', { title: f.title, body: f.text, kind: f.kind, proposal: { kind: 'part-of', ticket: '1' }, mark: 'hold' });
  const all = [held, made];
  const fix = autopilot.fixTicket(all, () => false, null, (t) => plan.fixes(t, red) && t.id === '2061');
  assert.strictEqual(fix.id, '2061');
  assert.strictEqual(plan.startsFirst(4, 4, fix), true, 'all four slots are taken');
  assert.strictEqual(autopilot.fixTicket([held], () => false, null, (t) => plan.fixes(t, red)), null, 'the old ticket stays held');
});

test('a red with no test named gets its own title for each run', () => {
  const a = plan.filing(Object.assign({}, red, { tests: { names: [], files: [] } }), false);
  const b = plan.filing(Object.assign({}, red, { tests: { names: [], files: [] }, url: RUN.replace('52184627775', '52184627776') }), false);
  assert.notStrictEqual(a.title, b.title);
});

test('a refused rerun is one line with the command, and a red with no fix task for 30 minutes says so', () => {
  const line = plan.refusedLine(Object.assign({ refused: true }, red), null);
  assert.ok(line.line.includes('gh run rerun 52184627775 --failed -R acme/widgets') && line.line.includes(RUN), line.line);
  assert.ok(plan.refusedLine(Object.assign({ refused: true, fix: '2061' }, red), '2061').line.includes('2061'));
  const at = Date.parse(red.at);
  assert.strictEqual(plan.stuckLine(Object.assign({ working: false }, red), at + plan.STUCK_MS - 1), null);
  assert.ok(plan.stuckLine(Object.assign({ working: false }, red), at + plan.STUCK_MS).line.includes('30 minutes'));
  assert.strictEqual(plan.stuckLine(Object.assign({ working: true }, red), at + plan.STUCK_MS), null, 'a fix task is in work');
});

async function room(t, extra?) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-main-red-held-'));
  const answers = { runs: [], logs: {} };
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  answer({});
  const R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_CHAT_POLL_SECONDS: '1' }, extra));
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home);
  const ticket = async (body) => (await R.call('POST', '/tickets', Object.assign({ body: 'Do it.', repo }, body))).body.ticket;
  return { R, answer, ticket };
}
const run = (o?) => Object.assign({ databaseId: 1, workflowName: 'CI', status: 'completed', conclusion: 'success', url: 'https://github.com/acme/widgets/actions/runs/1', headSha: 'a'.repeat(40), event: 'push', createdAt: '2026-12-27T22:00:00Z' }, o);
const FAILED = run({ databaseId: 52184627775, conclusion: 'failure', url: RUN, headSha: 'b'.repeat(40), createdAt: '2026-12-27T23:00:00Z' });
const LOG = '# host-handoff.test.ts (11s, FAIL)\n# /tmp/office-test-controls-1/bad.test.ts (0s, FAIL)\n';

test('through a relay: gh refuses the rerun, the old ticket is held, and the relay files its own fix and starts it with every slot full', async (t) => {
  const { R, answer, ticket } = await room(t, { RELAY_AUTOPILOT_AT_ONCE: '1', RELAY_WIP_LIMIT: '8' });
  const busy = await ticket({ title: 'Busy work' });
  const old = await ticket({ title: 'host-handoff.test.ts is flaky', body: 'The test fails now and then.', kind: 'flaky' });
  assert.strictEqual((await R.call('POST', '/tickets/' + old.id + '/edit', { mark: 'hold' })).status, 200);
  answer({ runs: [run()] });
  assert.strictEqual((await R.call('POST', '/autopilot', { on: true })).status, 200);
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks.map((x) => x.ticket);
  await until(async () => (await tasks()).includes(busy.id), 'the busy task, which fills the one slot');
  answer({ runs: [FAILED, run()], logs: { 52184627775: LOG }, failRerun: { 52184627775: 'HTTP 403: Resource not accessible by integration' } });
  const mine = async () => (await R.call('GET', '/tickets')).body.tickets.filter((x) => x.id !== busy.id && x.id !== old.id);
  const filed = await until(async () => (await mine())[0], 'the new fix ticket');
  assert.match(filed.title, /52184627775/);
  assert.strictEqual((await mine()).length, 1, 'one new ticket, not two');
  await until(async () => (await tasks()).includes(filed.id), 'the fix to start with the slot full');
  assert.ok(!(await tasks()).includes(old.id), 'the held ticket did not start');
  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'main-fix');
  assert.strictEqual(items.length, 1);
  assert.ok(items[0].line.includes('gh run rerun 52184627775 --failed -R acme/widgets'), items[0].line);
  assert.strictEqual(items[0].severity, 'high');
});
