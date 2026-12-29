// One hidden scenario run by hand (relay/acceptance-run.ts, ticket 1359 part 2): the person starts it on one PR, a separate
// session holds the scenario in its brief and nowhere else, and its report is scored, posted on the PR and kept as status.json.
// Through a real relay with a fake `claude` and a fake `gh`.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, removeDir, until, sessionToken, ROOT, writeAnswers, runAsync } = require('./helpers.ts');
import { commentOf, briefOf, scenarioOf, judge, MARK } from '../acceptance-plan.ts';
import { isNews } from '../pr-comments-plan.ts';
import { tokenReaches } from '../token-routes.ts';
import * as seat from '../seat-folder.ts';

const CLI = path.join(ROOT, 'relay', 'ticket.ts');
const PR = 'https://github.com/acme/widgets/pull/12';
const GOAL = 'Open the board and drag the purple ticket onto the zebra column.';
const SECRET_GATE = 'The zebra column holds the purple ticket';
const scenario = { id: 'zebra-drag', title: 'Zebra drag', goal: GOAL, bar: 0.8, gates: [{ id: 'page-loads', text: 'The page loads' }, { id: 'zebra', text: SECRET_GATE }] };
const SAW = 'the unique words the runner saw: marmalade';

test('the comment on the PR holds the status, the score and each gate, and no scenario text or what the runner saw', () => {
  const s = scenarioOf(scenario);
  const failed = judge(s, { gates: [{ id: 'page-loads', passed: true, saw: SAW }, { id: 'zebra', passed: false, saw: SAW }], score: 1 }, 12, 'now');
  const text = commentOf(failed);
  assert.ok(text.startsWith(MARK + '\n## Hidden acceptance check: fail\n'), 'a failed gate shows as fail whatever the score of 1');
  assert.match(text, /score 1, bar 0\.8/);
  assert.match(text, /- zebra: fail/);
  assert.match(text, /- page-loads: pass/);
  for (const hidden of [GOAL, SECRET_GATE, 'The page loads', SAW, 'Zebra drag']) assert.ok(!text.includes(hidden), 'the PR comment must not hold: ' + hidden);
  const ok = commentOf(judge(s, { gates: [{ id: 'page-loads', passed: true }, { id: 'zebra', passed: true }], score: 0.9 }, 12, 'now'));
  assert.match(ok, /## Hidden acceptance check: success/);
  assert.ok(!/whatever the score/.test(ok), 'the fail sentence is only for a fail');
  assert.strictEqual(isNews({ own: [] }, { trusted: true, body: text, self: false }), false, 'the Dev is not sent the score as a review');
  assert.strictEqual(isNews({ own: [] }, { trusted: true, body: '## Review of a1b2c3d', self: false }), true, 'a review is still news');
});

test('only the runner holds the scenario: the brief has it, a Dev and a reviewer are denied the folder, and only the runner may report', () => {
  const brief = briefOf(scenarioOf(scenario), PR, 'http://localhost:41422', CLI);
  for (const words of [GOAL, SECRET_GATE, 'page-loads', PR, 'accept-report']) assert.ok(brief.includes(words), 'The brief says: ' + words);
  assert.ok(!brief.includes('0.8'), 'the bar is not in the brief, so the runner scores honestly');
  for (const role of ['dev', 'reviewer']) assert.ok(seat.deny(role).some((r) => /acceptance\/\*\*/.test(r) && r.startsWith('Read(')), role + ' may not read the acceptance folder');
  for (const role of ['dev', 'reviewer']) for (const f of ['sessions.json', 'deliveries.json']) assert.ok(seat.deny(role).some((r) => r.startsWith('Read(') && r.endsWith(f + ')')), role + ' may not read ' + f + ', where the typed brief waits');
  const walls = seat.deny('acceptance');
  assert.ok(walls.some((r) => r.startsWith('Edit(') && !/acceptance/.test(r)), 'it cannot edit the relay\'s folder');
  for (const tool of ['Read', 'Edit', 'Write']) assert.ok(walls.some((r) => r.startsWith(tool + '(') && /acceptance\/\*\*/.test(r)), 'it cannot ' + tool + ' the folder of the other scenarios');
  assert.deepStrictEqual(seat.deny('nobody'), [], 'an unknown role has no walls');
  const runner = { role: 'acceptance' };
  assert.ok(tokenReaches(runner, 'POST', '/acceptance/report'));
  for (const other of [{ role: 'reviewer' }, { task: 't1' }, { lead: true }, { role: 'security' }]) assert.ok(!tokenReaches(other, 'POST', '/acceptance/report'), JSON.stringify(other));
  assert.ok(!tokenReaches(runner, 'POST', '/acceptance/run'), 'a session does not start a run');
  assert.ok(!tokenReaches(runner, 'POST', '/tickets'), 'the runner files no ticket');
});

test('a hidden scenario run: its own session, the scenario in its brief only, the score on the PR, and status.json', async (t) => {
  const gh = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_SECURITY_GRACE_MS: '300', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: gh });
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(gh); } });
  const stateDir = path.join(R.home, '.office-world');
  const before = process.env.RELAY_STATE_DIR;
  process.env.RELAY_STATE_DIR = stateDir;
  const acceptance = await import('../acceptance.ts');
  acceptance.saveScenario(scenario);
  t.after(() => { if (before === undefined) delete process.env.RELAY_STATE_DIR; else process.env.RELAY_STATE_DIR = before; });
  const read = (f) => { try { return fs.readFileSync(path.join(gh, f), 'utf8'); } catch (e) { return ''; } };
  writeAnswers(gh, JSON.stringify({}));
  const repo = makeRepo(R.home);
  const dev = (await R.call('POST', '/terminals', { cwd: repo, task: 'a ticket', title: 'Dev' })).body;

  assert.strictEqual((await R.call('POST', '/acceptance/run', { scenario: 'nope', pr: PR })).status, 404);
  assert.strictEqual((await R.call('POST', '/acceptance/run', { scenario: 'zebra-drag', pr: 'twelve' })).status, 400);
  const started = await R.call('POST', '/acceptance/run', { scenario: 'zebra-drag', pr: PR });
  assert.strictEqual(started.status, 201, JSON.stringify(started.body));
  assert.strictEqual((await R.call('POST', '/acceptance/run', { scenario: 'zebra-drag', pr: PR })).status, 409, 'one at a time');

  const all = (await R.call('GET', '/terminals')).body.terminals;
  const runner = all.find((x) => x.id === started.body.terminal);
  assert.strictEqual(runner.role, 'acceptance');
  assert.ok(!runner.task && !runner.pr, 'not a Dev and not a reviewer: no task, no PR of its own');
  assert.notStrictEqual(runner.id, dev.id);
  assert.strictEqual(runner.work.role, 'acceptance');

  const screen = await until(async () => { const s = await R.screen(runner.id); return s.includes('accept-report') && s; }, 'the whole brief');
  assert.ok(screen.includes('purple ticket') && screen.includes('page-loads'), 'the runner is told the scenario');
  assert.ok(!(await R.screen(dev.id)).includes('purple ticket'), 'the Dev never sees it');
  const shown = JSON.stringify([(await R.call('GET', '/terminals')).body, (await R.call('GET', '/acceptance/run')).body, (await R.call('GET', '/tasks')).body]);
  assert.ok(!shown.includes('purple') && !shown.includes(SECRET_GATE), 'no route the room page polls holds the scenario');
  assert.strictEqual((await R.call('GET', '/acceptance/run')).body.scenario, 'zebra-drag');

  const token = await until(() => { try { return sessionToken(runner.sessionId); } catch (e) { return null; } }, 'the runner token');
  const devToken = await until(() => { try { return sessionToken(dev.sessionId); } catch (e) { return null; } }, 'the Dev token');
  const send = (tok, run) => runAsync(process.execPath, [CLI, 'accept-report'], { env: { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: tok }, input: typeof run === 'string' ? run : JSON.stringify(run) });
  const gates = (a, b) => [{ id: 'page-loads', passed: a, saw: SAW }, { id: 'zebra', passed: b, saw: SAW }];

  assert.notStrictEqual((await send(devToken, { gates: gates(true, true), score: 1 })).status, 0, 'a Dev cannot report');
  assert.strictEqual((await R.call('POST', '/acceptance/report', { gates: gates(true, true), score: 1 })).status, 403, 'the person is not the runner');
  assert.strictEqual((await R.call('POST', '/acceptance/run', { scenario: 'zebra-drag', pr: PR }, { 'X-Office-Token': token })).status, 401, 'the runner starts no run');
  assert.strictEqual(read('posted.log'), '');

  const bad = await R.call('POST', '/acceptance/report', { gates: [{ id: 'other', passed: true }], score: 1 }, { 'X-Office-Token': token });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual((await R.call('POST', '/acceptance/report', { gates: gates(true, true), score: 7 }, { 'X-Office-Token': token })).status, 400);
  assert.strictEqual(read('posted.log'), '', 'a refused report posts nothing');

  // gh cannot post: nothing is kept, and the same report works once gh does.
  writeAnswers(gh, JSON.stringify({ fail: 'no network' }));
  const failedPost = await R.call('POST', '/acceptance/report', { gates: gates(true, false), score: 1, saw: SAW }, { 'X-Office-Token': token });
  assert.strictEqual(failedPost.status, 502);
  assert.strictEqual(acceptance.status('zebra-drag', 12), null, 'no half state: no status.json when the comment did not post');
  writeAnswers(gh, JSON.stringify({}));

  const sent = await send(token, { gates: gates(true, false), score: 1, saw: SAW });
  assert.strictEqual(sent.status, 0, sent.stderr);
  assert.match(sent.stdout, /fail, score 1/);
  const posted = read('posted.log');
  assert.ok(posted.startsWith(PR + '\n' + MARK + '\n## Hidden acceptance check: fail\n'), posted);
  assert.match(posted, /- zebra: fail/);
  for (const hidden of ['purple', SECRET_GATE, 'marmalade']) assert.ok(!posted.includes(hidden), 'the PR comment must not hold: ' + hidden);
  const kept = acceptance.status('zebra-drag', 12);
  assert.strictEqual(kept.status, 'fail', 'a failed gate is a fail whatever the score of 1');
  assert.strictEqual(kept.score, 1);
  assert.strictEqual((await R.call('POST', '/acceptance/report', { gates: gates(true, true), score: 1 }, { 'X-Office-Token': token })).status, 409, 'a run reports once');
  assert.strictEqual(read('posted.log').split('\n---\n').length, 2, 'one comment');

  await R.hook({ hook_event_name: 'Stop', session_id: runner.sessionId.slice(0, 12) });
  await until(async () => !(await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === runner.id), 'the runner to leave');
  assert.strictEqual((await R.call('GET', '/acceptance/run')).body.running, null);
});
