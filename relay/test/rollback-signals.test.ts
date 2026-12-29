// The rollback signals through a real relay (relay/rollback-signals.ts) and a fake gh: each signal lowers the trust level by one
// while the switch is on (once for each PR in 24 hours), one Needs you item names it, a third in 24 hours lowers nothing and still goes on Needs you, nothing
// changes while the switch is off or for a PR a person merged, and no session's token reaches the switch.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, makeRepo, until, removeDir, writeAnswers, sessionToken } from './helpers.ts';

const PR = (n) => 'https://github.com/acme/widgets/pull/' + n;
const SHA = 'c'.repeat(40);
const LATER = '2099-01-01T00:00:00Z', EARLIER = '2020-01-01T00:00:00Z';
const mergeOf = (n, o?) => Object.assign({ pr: PR(n), number: n, repo: 'acme/widgets', base: null, ticket: null, task: null, by: 'Autopilot', at: EARLIER, doneSeen: null }, o);

async function room(t, merges, extra?) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-rollback-gh-'));
  const file = path.join(ghDir, 'rollback-signals.json');
  const answers: Record<string, any> = {};
  const answer = (o) => { Object.assign(answers, o); writeAnswers(ghDir, JSON.stringify(answers)); };
  answer({});
  fs.writeFileSync(file, JSON.stringify({ t: { merges } }));
  const R = await relay(Object.assign({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0', RELAY_CHAT_POLL_SECONDS: '1', RELAY_MAIN_CI_POLL_SECONDS: '1', RELAY_ROLLBACK_SIGNALS_FILE: file }, extra));
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), { call } = R;
  const ticket = (await call('POST', '/tickets', { title: 'Add the lobby cards', body: 'Do it.', repo })).body.ticket;
  await call('POST', '/tickets/' + ticket.id + '/start', {});
  const atAutopilot = async () => {
    await call('POST', '/settings', { values: { leadStops: true } });
    await call('POST', '/reviews', { auto: true, again: true });
    await call('POST', '/autopilot', { on: true });
  };
  const items = async () => (await call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'rollback-signal');
  const calls = () => { try { return fs.readFileSync(path.join(ghDir, 'calls.log'), 'utf8').split('\n').filter((l) => /^pr list .*merged/.test(l)).length; } catch (e) { return 0; } };
  const autopilotOn = async () => (await call('GET', '/autopilot')).body.on;
  return { R, call, answer, repo, ticket, atAutopilot, items, calls, autopilotOn, ghDir, file };
}
const revert = (n, of, at?) => ({ number: n, headRefName: 'revert-' + of + '-abc', body: '', url: PR(n), mergedAt: at || LATER });

test('a revert of a PR Autopilot merged lowers the level by one and puts one item on Needs you, once', async (t) => {
  const W = await room(t, [mergeOf(7)]);
  await W.call('POST', '/settings', { values: { rollbackSignals: true } });
  await W.atAutopilot();
  assert.strictEqual(await W.autopilotOn(), true, 'level 5');
  W.answer({ merged: [revert(9, 7)] });
  const [item] = await until(async () => { const l = await W.items(); return l.length && l; }, 'the item');
  assert.strictEqual(await W.autopilotOn(), false, 'one step down from Autopilot');
  assert.match(item.line, /^Rollback signal: a PR the room merged was reverted on main\. PR https:\/\/github\.com\/acme\/widgets\/pull\/7\. The relay lowered the trust level from 5, Autopilot: turned off Autopilot/);
  assert.strictEqual(item.pr, PR(7));
  const looked = W.calls();
  await until(() => W.calls() >= looked + 2, 'two more looks');
  assert.strictEqual((await W.items()).length, 1, 'the same revert is one item');
  assert.strictEqual((await W.call('GET', '/manager')).body.lowered.length, 1, 'kept with the manager\'s lowerings');
});

test('main red on the commit of a PR Autopilot merged, and a reopened ticket, and a bug ticket, each lower the level by one', async (t) => {
  const W = await room(t, [mergeOf(7, { ticket: 'T-1', doneSeen: '2026-12-16T00:00:00Z' }), mergeOf(8), mergeOf(9)]);
  await W.call('POST', '/settings', { values: { rollbackSignals: true } });
  await W.atAutopilot();
  const first = await until(async () => { const l = await W.items(); return l.length && l; }, 'the reopened item');
  assert.match(first[0].line, /^Rollback signal: the ticket of a PR the room merged was reopened \(ticket T-1\)\. PR .*pull\/7\. The relay lowered the trust level from 5, Autopilot/);
  assert.strictEqual(await W.autopilotOn(), false);

  await W.atAutopilot();
  W.answer({ runs: [{ databaseId: 5, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/5', headSha: SHA, event: 'push', createdAt: LATER }], api: { ['repos/acme/widgets/commits/' + SHA + '/pulls']: [{ number: 8 }] } });
  const second = await until(async () => { const l = await W.items(); return l.length === 2 && l; }, 'the red item');
  assert.match(second.find((i) => /went red/.test(i.line)).line, /^Rollback signal: main went red on the merge commit of a PR the room merged\. PR .*pull\/8\. The relay lowered the trust level from 5, Autopilot/);
  assert.strictEqual(await W.autopilotOn(), false);
  assert.strictEqual((await W.call('GET', '/manager')).body.lowered.length, 2);

  await W.atAutopilot();
  assert.strictEqual((await W.call('POST', '/tickets', { title: 'Cards vanish', body: 'They vanished after PR #9 merged.', kind: 'bug', repo: W.repo })).status, 201);
  const third = await until(async () => { const l = await W.items(); return l.length === 3 && l; }, 'the bug item');
  const line = third.find((i) => /bug ticket/.test(i.line)).line;
  assert.match(line, /^Rollback signal: a bug ticket names a PR the room merged \(ticket T-\d+\)\. PR .*pull\/9\. The trust level was lowered 2 times in the last day already, so it stays at 5, Autopilot\./);
  assert.strictEqual(await W.autopilotOn(), true, 'the third lowers nothing');
  assert.strictEqual((await W.call('GET', '/manager')).body.lowered.length, 2);
});

test('with the switch off nothing changes, and a signal there before it went on does not count', async (t) => {
  const W = await room(t, [mergeOf(7)]);
  assert.strictEqual((await W.call('GET', '/settings')).body.settings.find((s) => s.name === 'rollbackSignals').value, false);
  await W.atAutopilot();
  W.answer({ merged: [revert(9, 7)] });
  await W.call('POST', '/settings', { values: { managerLowersTrust: true } });
  assert.strictEqual(W.calls(), 0, 'off: it does not even look');
  assert.strictEqual(await W.autopilotOn(), true);
  assert.deepStrictEqual(await W.items(), []);
  W.answer({ merged: [revert(9, 7, EARLIER)] });
  await W.call('POST', '/settings', { values: { rollbackSignals: true } });
  await until(() => W.calls() >= 2, 'two looks with the switch on');
  assert.strictEqual(await W.autopilotOn(), true, 'a revert from before the switch went on is not a signal');
  assert.deepStrictEqual(await W.items(), []);
  W.answer({ merged: [revert(9, 7, EARLIER), revert(10, 7)] });
  await until(async () => (await W.items()).length === 1, 'the new revert');
  assert.strictEqual(await W.autopilotOn(), false);
});

test('a revert of a PR a person merged lowers nothing, and a level with no rung is told and not lowered', async (t) => {
  const W = await room(t, [mergeOf(7)]);
  await W.call('POST', '/settings', { values: { rollbackSignals: true } });
  await W.atAutopilot();
  W.answer({ merged: [revert(11, 6), revert(12, 5)] });
  const looked = W.calls();
  await until(() => W.calls() >= looked + 2, 'two looks');
  assert.strictEqual(await W.autopilotOn(), true, 'PRs 5 and 6 were not merged by the room');
  assert.deepStrictEqual(await W.items(), []);
  await W.call('POST', '/autopilot', { on: false });
  await W.call('POST', '/settings', { values: { leadStops: false } });
  await W.call('POST', '/reviews', { auto: true, again: false });
  W.answer({ merged: [revert(13, 7)] });
  const [item] = await until(async () => { const l = await W.items(); return l.length && l; }, 'the item');
  assert.match(item.line, /The room is at 0, You drive, which has no rollback signals, so the trust level stays\./);
  assert.strictEqual((await W.call('GET', '/reviews')).body.auto, true);
});

test('no session\'s token reaches the switch', async (t) => {
  const W = await room(t, []);
  for (const role of ['pm', 'manager', 'dev']) {
    const s = (await W.call('POST', '/terminals', Object.assign({ cwd: W.repo, title: role }, role === 'dev' ? {} : { role }))).body;
    const token = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
    assert.strictEqual((await W.call('POST', '/settings', { values: { rollbackSignals: true } }, token)).status, 403, role);
  }
  assert.strictEqual((await W.call('GET', '/settings')).body.settings.find((s) => s.name === 'rollbackSignals').value, false);
});

test('a second signal for a PR that already lowered in the last day lowers nothing and still goes on Needs you, and another PR still lowers', async (t) => {
  const W = await room(t, [mergeOf(7), mergeOf(8)]);
  await W.call('POST', '/settings', { values: { rollbackSignals: true } });
  await W.atAutopilot();
  W.answer({ runs: [{ databaseId: 5, workflowName: 'CI', status: 'completed', conclusion: 'failure', url: 'https://github.com/acme/widgets/actions/runs/5', headSha: SHA, event: 'push', createdAt: LATER }], api: { ['repos/acme/widgets/commits/' + SHA + '/pulls']: [{ number: 8 }] } });
  await until(async () => (await W.items()).length === 1, 'the red item');
  assert.strictEqual(await W.autopilotOn(), false, 'the red lowered');
  await W.atAutopilot();
  W.answer({ merged: [revert(9, 8)] });
  const second = await until(async () => { const l = await W.items(); return l.length === 2 && l; }, 'the revert item');
  assert.match(second.find((i) => /reverted/.test(i.line)).line, /^Rollback signal: a PR the room merged was reverted on main\. PR .*pull\/8\. The trust level was already lowered for this PR in the last day, so it stays at 5, Autopilot\. The rest is yours\./);
  assert.strictEqual(await W.autopilotOn(), true, 'one incident lowers once');
  assert.strictEqual((await W.call('GET', '/manager')).body.lowered.length, 1);
  W.answer({ merged: [revert(9, 8), revert(10, 7)] });
  await until(async () => (await W.items()).length === 3, 'the item of the other PR');
  assert.strictEqual(await W.autopilotOn(), false, 'another PR lowers');
  assert.strictEqual((await W.call('GET', '/manager')).body.lowered.length, 2);
});
