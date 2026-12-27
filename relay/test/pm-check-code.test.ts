// 1779: the relay reads the merged PRs and the log of main for a ticket's id, then Autopilot's PM check holds a clear answer with no PM turn,
// and sends the PM the rest with what was searched. No timer: each read is a fake that answers when the test says.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-code-'));
process.env.RELAY_PM_CHECK_MS = '60000';
process.env.RELAY_PM_TRUST = '2';
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const { fake } = require('./fake-module.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');

const CH = 'room';
const PM = { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: 's1' };
const ticket = (id, title = 'Ticket ' + id) => ({ id, repo: '/r', createdAt: '2026-11-25T09:00:00Z', title, status: 'ready', body: 'Do it.' });
const MERGED = JSON.stringify([{ number: 9, title: 'Work', body: 'Ticket: #7\n', mergedAt: '2026-12-01T00:00:00Z' }]);

function setup(t, io) {
  const texts: string[] = [], tallied: string[] = [];
  const real = { all: terminal.all };
  terminal.all = () => [PM];
  fake('delivery.ts', { save: (channel, d) => { texts.push(d.text); }, drop: () => {} });
  pmCheck.forget(); require('../pm-check-prs.ts').seed([]); code.forget(); code.use(io); pmCheck.onTally((who) => tallied.push(who));
  t.after(() => { Object.assign(terminal, { all: real.all }); fake('delivery.ts', {}); pmCheck.forget(); code.forget(); code.use(); pmCheck.onTally(); });
  return { texts, tallied };
}
const git = (log = '') => async (repo, args) => (args[0] === 'log' ? log : args[0] === 'symbolic-ref' ? 'main\n' : 'sha\n');

test('readAll reads the PRs and the log, and a failed read is null, not empty', async () => {
  const got = await code.readAll(ticket('7'), { gh: async () => MERGED, git: git('abc123\t2026-12-02T00:00:00Z\t7: the work\n') });
  assert.deepStrictEqual([got.merged.length, got.log], [1, [{ sha: 'abc123', at: '2026-12-02T00:00:00Z', subject: '7: the work' }]]);
  const failed = await code.readAll(ticket('7'), { gh: async () => { throw new Error('rate limit'); }, git: async () => { throw new Error('no repo'); } });
  assert.deepStrictEqual(failed, { merged: null, log: null });
});

test('the first look waits for the read; a merged PR that names the ticket then holds it with no brief typed', async (t) => {
  const { texts, tallied } = setup(t, { gh: async () => MERGED, git: git() });
  const A = ticket('7');
  assert.match(pmCheck.consult(CH, A, [A]).wait, /Checking 7 against main/);
  await code.settled(A);
  const out = pmCheck.consult(CH, A, [A]);
  assert.deepStrictEqual([out.hold.answer, out.hold.action, out.go, out.wait], ['not-needed', 'close', undefined, undefined]);
  assert.deepStrictEqual(texts, [], 'the PM was not asked');
  pmCheck.heldByCode(CH, '7');
  assert.deepStrictEqual(tallied, ['code']);
});

test('a ticket nothing names goes to the PM, with what the relay searched in the brief, and is counted as sent', async (t) => {
  const { texts, tallied } = setup(t, { gh: async () => '[]', git: git() });
  const B = ticket('8');
  pmCheck.consult(CH, B, [B]);
  await code.settled(B);
  assert.ok(pmCheck.consult(CH, B, [B]).wait);
  assert.strictEqual(texts.length, 1);
  assert.match(texts[0], /already searched the merged pull requests and the log of main[^]*nothing names it/);
  assert.deepStrictEqual(tallied, ['pm']);
});

test('a hold the relay could not carry out sends the ticket to the PM on the next look', async (t) => {
  const { texts, tallied } = setup(t, { gh: async () => MERGED, git: git() });
  const A = ticket('7');
  pmCheck.consult(CH, A, [A]);
  await code.settled(A);
  assert.ok(pmCheck.consult(CH, A, [A]).hold);
  pmCheck.holdFailed(CH, '7');
  assert.ok(pmCheck.consult(CH, A, [A]).wait);
  assert.strictEqual(texts.length, 1);
  assert.deepStrictEqual(tallied, ['pm']);
});

test('a read that never ends does not hold the ticket for good: past the limit the PM is asked with the read marked failed', async (t) => {
  const { texts } = setup(t, { gh: () => new Promise(() => {}), git: git() });
  const C = ticket('9');
  const real = Date.now;
  t.after(() => { Date.now = real; });
  assert.match(pmCheck.consult(CH, C, [C]).wait, /Checking 9/);
  assert.deepStrictEqual(texts, []);
  Date.now = () => real() + 61 * 1000;
  assert.ok(pmCheck.consult(CH, C, [C]).wait);
  assert.match(texts[0], /could not search/);
});

test('a duplicate of an older open ticket is held with the ticket to keep named', async (t) => {
  setup(t, { gh: async () => '[]', git: git() });
  const old = { ...ticket('3', 'Retry the flaky upload test with a cleaner fixture'), createdAt: '2026-11-01T00:00:00Z' };
  const B = ticket('8', 'Retry the flaky upload test with a cleaner fixture');
  pmCheck.consult(CH, B, [B, old]);
  await code.settled(B);
  const out = pmCheck.consult(CH, B, [B, old]);
  assert.deepStrictEqual([out.hold.answer, out.hold.action, out.hold.ids], ['duplicate', 'merge', ['3']]);
});

test('worker controls: the read is reused for 3 minutes and read again after, and a ticket of the same id filed later is read fresh', async (t) => {
  let reads = 0;
  setup(t, { gh: async () => { reads += 1; return '[]'; }, git: git() });
  const A = ticket('7'), T0 = Date.parse('2026-12-18T00:00:00Z');
  code.look(A, T0);
  await code.settled(A);
  assert.strictEqual(reads, 1);
  code.look(A, T0 + 2 * 60 * 1000);
  await code.settled(A);
  assert.strictEqual(reads, 1, 'negative: inside the keep time nothing is read again');
  code.look(A, T0 + 4 * 60 * 1000);
  await code.settled(A);
  assert.strictEqual(reads, 2, 'positive: past the keep time the worker reads again, so a PR that merged since is seen');
  code.look({ ...A, createdAt: '2026-12-18T01:00:00Z' }, T0 + 4 * 60 * 1000);
  await code.settled(A);
  assert.strictEqual(reads, 3, 'a ticket made again under the same id is another ticket');
});

test('worker controls: a merged PR that names the ticket holds it, and the same facts with a PR that names ticket 70 do not', async (t) => {
  const { texts } = setup(t, { gh: async () => JSON.stringify([{ number: 9, title: 'Work', body: 'Ticket: #70\n', mergedAt: '2026-12-01T00:00:00Z' }]), git: git() });
  const A = ticket('7');
  pmCheck.consult(CH, A, [A]);
  await code.settled(A);
  const out = pmCheck.consult(CH, A, [A]);
  assert.strictEqual(out.hold, undefined, 'a PR for ticket 70 is not ticket 7');
  assert.ok(out.wait);
  assert.strictEqual(texts.length, 1, 'the PM is asked instead');
});
