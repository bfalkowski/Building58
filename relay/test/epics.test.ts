// Epics through a running relay (relay/epics.ts): making one cuts the branch and writes it as the base of each ticket, a refused or failed
// make leaves nothing, a session's token cannot make one, and the Lead's merge door refuses an epic's landing PR with its merge rung on.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sessionToken } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t'].concat(args), { cwd, encoding: 'utf8' }).trim();
const branches = (repo) => sh(repo, 'branch', '--list', 'epic/*');
const ticket = async (R, id) => (await R.call('GET', '/tickets')).body.tickets.find((t) => t.id === id);

test('making an epic cuts its branch, sets it as the base of each ticket, and refuses what cannot join, leaving nothing', async (t) => {
  const R = await relay();
  t.after(R.stop);
  const repo = makeRepo(R.home), main = sh(repo, 'symbolic-ref', '--short', 'HEAD');
  const ids = [];
  for (const title of ['First part', 'Second part', 'Third part']) ids.push((await R.call('POST', '/tickets', { title, repo })).body.ticket.id);
  const [a, b, c] = ids;

  const one = await R.call('POST', '/epics', { name: 'Pair', tickets: [a] });
  assert.deepStrictEqual([one.status, one.body.error], [409, 'bad_tickets']);
  const missing = await R.call('POST', '/epics', { name: 'Pair', tickets: [a, 'T-999'] });
  assert.deepStrictEqual([missing.status, missing.body.error], [404, 'no_ticket']);
  assert.strictEqual(branches(repo), '', 'a refused epic cuts no branch');
  assert.strictEqual((await ticket(R, a)).base, main, 'and moves no base');

  const made = await R.call('POST', '/epics', { name: 'Pair', tickets: [a, b] });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const branch = made.body.epic.branch;
  assert.match(branch, /^epic\/E1-pair$/);
  assert.match(branches(repo), /epic\/E1-pair/);
  assert.strictEqual(sh(repo, 'rev-parse', branch), sh(repo, 'rev-parse', main), 'cut from the base');
  assert.strictEqual((await ticket(R, a)).base, branch);
  assert.strictEqual((await ticket(R, b)).base, branch);
  assert.strictEqual((await ticket(R, a)).epic, 'E1');
  assert.strictEqual((await ticket(R, c)).base, main, 'a ticket outside the epic keeps its base');
  assert.strictEqual((await R.call('GET', '/epics')).body.epics.length, 1);

  const again = await R.call('POST', '/epics', { name: 'Other', tickets: [b, c] });
  assert.deepStrictEqual([again.status, again.body.error], [409, 'in_epic'], 'a ticket belongs to at most one epic');
  assert.strictEqual(branches(repo).split('\n').length, 1, 'and the refused epic cut no second branch');
  assert.strictEqual((await ticket(R, c)).base, main);
});

test('a session\'s token cannot make an epic', async (t) => {
  const R = await relay();
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/tickets', { title: 'A', repo })).body.ticket.id, b = (await R.call('POST', '/tickets', { title: 'B', repo })).body.ticket.id;
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const headers = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'its token') };
  const r = await R.call('POST', '/epics', { name: 'Pair', tickets: [a, b] }, headers);
  assert.ok([401, 403].includes(r.status), String(r.status));
  assert.strictEqual(branches(repo), '');
  assert.strictEqual((await R.call('POST', '/epics', { name: 'Pair', tickets: [a, b] })).status, 201, 'the person may');
});

test('the Lead with the merge rung on is refused an epic\'s landing PR, and a PR that is not one is not refused for that', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  fs.mkdirSync(path.join(home, '.office-world'), { recursive: true });
  const epic = { id: 'E1', name: 'Pair', branch: 'epic/E1-pair', repo: '/r', from: 'main', tickets: ['T-1', 'T-2'], state: 'open', landing: { url: 'https://github.com/acme/widgets/pull/9', number: 9 }, conflict: null, red: null };
  fs.writeFileSync(path.join(home, '.office-world', 'epics.json'), JSON.stringify({ t: [epic] }));
  const R = await relay({}, home);
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const s = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: s.sessionId.slice(0, 12), title: '' });
  await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((y) => y.id === s.id && y.talked), 'the session to talk');
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: s.id, merge: true })).status, 200);
  const headers = { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'its token') };
  for (const pr of ['9', '#9', 'https://github.com/acme/widgets/pull/9']) {
    const r = await R.call('POST', '/merge', { pr, why: 'Looks fine' }, headers);
    assert.deepStrictEqual([r.status, r.body.condition], [403, 'epic-landing'], pr);
  }
  const other = await R.call('POST', '/merge', { pr: '7', why: 'Looks fine' }, headers);
  assert.deepStrictEqual([other.status, other.body.error], [404, 'not_a_task'], 'any other PR goes to the usual checks');
});
