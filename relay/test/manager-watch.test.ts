// The manager's watch through a real relay (relay/manager-watch.ts): a sign of stuck work becomes one note and one
// item on Needs you, never a ticket, one while the problem lasts, gone when the sign is gone, and the watch changes nothing it reads.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, makeRepo, until, removeDir, writeAnswers } from './helpers.ts';

const ENV = { RELAY_MANAGER_WATCH_SECONDS: '1', RELAY_MANAGER_BUILDING_MS: '100', RELAY_MANAGER_SLOT_MS: '100', RELAY_MANAGER_BRIEF_MS: '3600000' };

test('the manager notes a task that stopped moving, puts one item on Needs you and files no ticket, and a stopped Dev is a second note', async (t) => {
  const R = await relay(ENV), { call } = R, repo = makeRepo(R.home);
  t.after(R.stop);
  const notes = async () => (await call('GET', '/manager')).body.notes;
  const mine = async () => (await call('GET', '/tickets')).body.tickets.filter((x) => (x.labels || []).includes('manager'));
  const items = async () => (await call('GET', '/needs-you')).body.items;

  const ticket = (await call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  const before = JSON.stringify((await call('GET', '/tasks/' + task.id)).body.task.state);

  const quiet = await until(async () => (await notes()).find((n) => n.kind === 'quiet'), 'the note about a quiet task');
  assert.strictEqual(quiet.ticket, ticket.id);
  assert.strictEqual(quiet.terminal, task.worker.terminal);
  assert.match(quiet.reason, new RegExp(ticket.id + ' is in Building, and no hook, push or PR change came'));
  assert.ok(quiet.say.length > 0 && quiet.say.length <= 140);

  const item = await until(async () => (await items()).find((i) => i.kind === 'manager-note' && /no hook, push or PR change/.test(i.line)), 'the Needs you item');
  assert.strictEqual(item.ticket, ticket.id);
  const open = (await call('GET', '/manager')).body.open.find((o) => o.key === quiet.key);
  assert.deepStrictEqual([open.tasks, open.tickets], [[task.id], [ticket.id]]);
  assert.deepStrictEqual(await mine(), [], 'no ticket');
  const logged = (await call('GET', '/jams')).body.jams.filter((j) => j.ticket === ticket.id && j.by === 'room' && j.kind === 'dev-idle');
  assert.strictEqual(logged.length, 1, 'the quiet row logs its jam kind once');

  const seq = (await notes()).slice(-1)[0].seq;
  const looks = (await call('GET', '/manager')).body.looks;
  await until(async () => (await call('GET', '/manager')).body.looks >= looks + 2, 'two more looks');
  assert.deepStrictEqual((await notes()).filter((n) => n.kind === 'quiet').length, 1, 'one note while it lasts');
  assert.strictEqual((await notes()).slice(-1)[0].seq, seq);
  assert.strictEqual((await items()).filter((i) => i.kind === 'manager-note' && /no hook, push or PR change/.test(i.line)).length, 1, 'one item while it lasts');
  assert.strictEqual(JSON.stringify((await call('GET', '/tasks/' + task.id)).body.task.state), before, 'the task is as it was');

  await call('POST', '/terminals/' + task.worker.terminal + '/stop', {});
  const slot = await until(async () => (await notes()).find((n) => n.kind === 'slot'), 'the note about a slot with no Dev');
  assert.match(slot.reason, new RegExp(ticket.id + ' holds a building slot with no Dev'));
  await until(async () => (await items()).find((i) => i.kind === 'manager-note' && /building slot with no Dev/.test(i.line)), 'an item for the slot');
  assert.deepStrictEqual(await mine(), [], 'still no ticket');
  assert.strictEqual((await call('GET', '/tasks/' + task.id)).body.task.state, 'building', 'the watch did not move the task');
  assert.strictEqual((await call('GET', '/jams')).body.jams.filter((j) => j.ticket === ticket.id && j.by === 'room').length, 2, 'the slot row logged its own, and the quiet one is not logged again');

  assert.strictEqual((await call('GET', '/manager', undefined, { 'X-Office-Token': 'nope' })).status, 401);
});

test('the watch is off at 0, and its limits are on the route', async (t) => {
  const R = await relay({ RELAY_MANAGER_WATCH_SECONDS: '' }), { call } = R;
  t.after(R.stop);
  const got = (await call('GET', '/manager')).body;
  assert.strictEqual(got.on, false);
  assert.deepStrictEqual(got.notes, []);
  assert.strictEqual(got.limits.buildingMinutes, 60);
  assert.ok(!Object.hasOwn(got.limits, 'skipMinutes'), 'no limit for a rejected blocker: Autopilot starts that ticket');
});

test('a check that fails on three commits in a row is a note, and a pass starts the count again', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_GH_FRESH_MS: '0', RELAY_MANAGER_WATCH_SECONDS: '1', RELAY_MANAGER_BUILDING_MS: '3600000000', RELAY_MANAGER_SLOT_MS: '3600000000', RELAY_MANAGER_CHECK_FAILS: '3' }), { call } = R;
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), PR = 'https://github.com/acme/widgets/pull/7';
  const answer = (head, conclusion) => writeAnswers(ghDir, JSON.stringify({ prs: { [PR]: { state: 'OPEN', headRefOid: head, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: conclusion === 'EMPTY' ? [] : conclusion === 'ABSENT' ? [{ name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS' }] : [{ name: 'pipeline', status: 'COMPLETED', conclusion }] } } }));
  const notes = async () => (await call('GET', '/manager')).body.notes.filter((n) => n.kind === 'check');
  const ticket = (await call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  const sid = task.worker.sessionId || (await call('GET', '/terminals')).body.terminals.find((x) => x.id === task.worker.terminal).sessionId;
  answer('a'.repeat(40), 'FAILURE');
  await R.hook({ hook_event_name: 'PostToolUse', session_id: sid.slice(0, 12), pr_url: PR });
  const commits = async () => ((await call('GET', '/manager')).body.checks.find((c) => c.pr === PR) || { commits: 0 }).commits;
  const seen = async (head, commitsNow, conclusion?) => { answer(head, conclusion || 'FAILURE'); await until(async () => (await commits()) === commitsNow, 'the look at ' + head.slice(0, 1)); };
  await seen('b'.repeat(40), 1);
  await seen('c'.repeat(40), 2);
  assert.deepStrictEqual(await notes(), [], 'two failed commits are not enough');
  await seen('d'.repeat(40), 3);
  const [n] = await until(async () => { const l = await notes(); return l.length && l; }, 'the note about the check');
  assert.strictEqual(n.ticket, ticket.id);
  assert.match(n.reason, /The check pipeline failed on 3 commits of the PR of /);
  await seen('e'.repeat(40), 4);
  assert.strictEqual((await notes()).length, 1, 'one note while it lasts');
  const [open] = (await call('GET', '/manager')).body.open;
  assert.deepStrictEqual([(await call('GET', '/manager')).body.open.length, open.prs, open.tickets], [1, [PR], [ticket.id]]);
  assert.ok((await call('GET', '/needs-you')).body.items.some((i) => i.kind === 'manager-note' && i.pr === PR), 'the item names the PR');
  assert.deepStrictEqual((await call('GET', '/tickets')).body.tickets.filter((x) => (x.labels || []).includes('manager')), [], 'no ticket');
  await seen('f'.repeat(40), 0, 'SUCCESS');
  assert.strictEqual((await call('GET', '/manager')).body.open.length, 0, 'a pass ends it');
  assert.ok(!(await call('GET', '/needs-you')).body.items.some((i) => i.kind === 'manager-note'), 'the item left with the stall');
  await seen('1'.repeat(40), 1);
  await seen('2'.repeat(40), 2);
  assert.strictEqual((await notes()).length, 1, 'two failures after a pass are not three');
  answer('5'.repeat(40), 'EMPTY');
  const looks = (await call('GET', '/manager')).body.looks;
  await until(async () => (await call('GET', '/manager')).body.looks >= looks + 2, 'two looks at a commit with no checks yet');
  assert.strictEqual(await commits(), 2, 'a commit with no checks yet keeps the count');
  await seen('3'.repeat(40), 0, 'ABSENT');
  await seen('4'.repeat(40), 1);
  assert.strictEqual((await notes()).length, 1, 'a check absent from a commit that has other checks starts the count again');
  await seen('6'.repeat(40), 2);
  await seen('7'.repeat(40), 0, 'NEUTRAL');
  assert.strictEqual(await commits(), 0, 'a neutral check passes, so the failed commits are forgotten');
});

test('an item clears when the stall clears, and a stall that comes back is a new item, never a ticket', async (t) => {
  const R = await relay(Object.assign({}, ENV, { RELAY_MANAGER_BUILDING_MS: '5000' })), { call } = R, repo = makeRepo(R.home);
  t.after(R.stop);
  const tickets = async () => (await call('GET', '/tickets')).body.tickets.filter((x) => (x.labels || []).includes('manager'));
  const open = async () => (await call('GET', '/manager')).body.open;
  const lines = async () => (await call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'manager-note');

  const ticket = (await call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  await until(async () => (await lines()).length === 1, 'the item about the quiet task', 20000);
  const sid = task.worker.sessionId || (await call('GET', '/terminals')).body.terminals.find((x) => x.id === task.worker.terminal).sessionId;
  await R.hook({ hook_event_name: 'PostToolUse', session_id: sid.slice(0, 12) });
  await until(async () => (await open()).length === 0 && (await lines()).length === 0, 'the sign going away and the item with it');
  await until(async () => (await lines()).length === 1, 'the sign coming back', 20000);
  assert.deepStrictEqual(await tickets(), [], 'no ticket');
  assert.strictEqual((await call('POST', '/tasks/' + task.id + '/move', { to: 'done' })).status, 200);
  await until(async () => (await lines()).length === 0, 'the item leaving when the task is done');
});

test('an alert ticket an older watch left in Triage is closed once, with a note that alerts live on Needs you, and a proposal ticket stays', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-old-alerts-')), file = path.join(dir, 'tickets.json');
  const old = (id, extra) => Object.assign({ id, title: id + ': an old alert', body: 'x', status: 'triage', priority: 'normal', labels: ['manager'], createdBy: 'Manager', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', repo: dir }, extra);
  const alert = { key: 'quiet t1', kind: 'quiet', tasks: ['t1'], tickets: [], prs: [] };
  fs.writeFileSync(file, JSON.stringify({ t: { next: 4, tickets: [old('T-1', { alert }), old('T-2', { alert, status: 'ready' }), old('T-3', { title: 'Fix what can mislead: x' })] } }));
  const R = await relay({ RELAY_TICKETS_FILE: file, RELAY_MANAGER_WATCH_SECONDS: '1' }), { call } = R;
  t.after(async () => { try { await R.stop(); } finally { removeDir(dir); } });
  const byId = async () => Object.fromEntries((await call('GET', '/tickets')).body.tickets.map((x) => [x.id, x]));
  const closed = await until(async () => { const all = await byId(); return all['T-1'] && all['T-1'].status === 'rejected' && all['T-2'].status === 'rejected' && all; }, 'both old alerts closing');
  assert.match(closed['T-1'].notes.slice(-1)[0].text, /Manager alerts now live on Needs you/);
  assert.strictEqual(closed['T-3'].status, 'triage', 'a proposal is not an alert');
  const looks = (await call('GET', '/manager')).body.looks;
  await until(async () => (await call('GET', '/manager')).body.looks >= looks + 2, 'two more looks');
  assert.strictEqual((await byId())['T-1'].notes.length, closed['T-1'].notes.length, 'closed once');
});

test('worker controls: a stopped Dev on a task in Waiting on you holds no slot and is not noted, and the same stopped Dev on the task back in Building is noted once, with no ticket', async (t) => {
  const R = await relay({ RELAY_MANAGER_WATCH_SECONDS: '1', RELAY_MANAGER_BUILDING_MS: '3600000000', RELAY_MANAGER_SLOT_MS: '100', RELAY_MANAGER_BRIEF_MS: '3600000' }), { call } = R, repo = makeRepo(R.home);
  t.after(R.stop);
  const notes = async () => (await call('GET', '/manager')).body.notes;
  const ticket = (await call('POST', '/tickets', { title: 'Make a.txt say hello', body: 'Change a.txt.', repo })).body.ticket;
  const task = (await call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  assert.strictEqual((await call('POST', '/tasks/' + task.id + '/move', { to: 'waiting_on_you' })).status, 200);
  await call('POST', '/terminals/' + task.worker.terminal + '/stop', {});
  const looks = (await call('GET', '/manager')).body.looks;
  await until(async () => (await call('GET', '/manager')).body.looks >= looks + 3, 'three looks');
  assert.deepStrictEqual(await notes(), [], 'negative: a task that waits on you holds no building slot');
  assert.strictEqual((await call('POST', '/tasks/' + task.id + '/move', { to: 'building' })).status, 200);
  const slot = await until(async () => (await notes()).find((n) => n.kind === 'slot'), 'positive: the note about a slot with no Dev');
  assert.strictEqual(slot.ticket, ticket.id);
  assert.match(slot.reason, new RegExp(ticket.id + ' holds a building slot with no Dev, for '));
  assert.deepStrictEqual((await call('GET', '/tickets')).body.tickets.filter((x) => (x.labels || []).includes('manager')), []);
});
