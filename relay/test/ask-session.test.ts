// 1368: ticket.ts ask puts one question to the earlier session on a ticket (relay/ask-session.ts). The fork is read
// only, its answer is capped and cleaned before it is a note, a ticket takes a few asks, and each ask is a row in spend.
import path from 'path';
import { spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as ask from '../ask-session.ts';
import * as plan from '../metrics-plan.ts';
import { tokenReaches } from '../token-routes.ts';
import * as H from './helpers.ts';

const NOW = Date.UTC(2026, 11, 16);
const ID = '11111111-2222-3333-4444-555555555555';
const SESSIONS = [{ sessionId: 'aaaaaaaa-0000-0000-0000-000000000000', cwd: '/work/old', ticket: 'T-1', at: 1 }, { sessionId: ID, cwd: '/work/new', ticket: 'T-1', at: 2 }, { sessionId: 'bbbbbbbb-0000-0000-0000-000000000000', cwd: '/work/other', ticket: 'T-2', at: 3 }];
const out = (result, extra?) => JSON.stringify(Object.assign({ type: 'result', is_error: false, result, session_id: 'fork-1', usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 40 }, modelUsage: { 'claude-opus-5-5': { inputTokens: 999999, outputTokens: 888888, cacheReadInputTokens: 777777, cacheCreationInputTokens: 666666 } } }, extra));

function rig(over?) {
  const seen: any = { runs: [], spent: [], notes: [], count: 0 };
  const args = Object.assign({
    ticket: 'T-1', question: 'Why no retry?', sessions: SESSIONS,
    asked: () => seen.count,
    spend: (ticket, session, tokens, models) => { seen.count++; seen.spent.push({ ticket, session, tokens, models }); },
    add: async (text) => { seen.notes.push(text); return [200, { ok: true }]; },
    has: () => true,
    runner: async (cwd, argv, input) => { seen.runs.push({ cwd, argv, input }); return { code: 0, out: out('Because the relay retries already.'), err: '' }; }
  }, over);
  return { seen, go: () => ask.run(args as any) };
}

test('an ask on a ticket with no earlier session says so, and starts nothing', async () => {
  const r = rig({ ticket: 'T-9' });
  const [status, body] = await r.go();
  assert.strictEqual(status, 409);
  assert.strictEqual(body.error, 'no_session');
  assert.match(body.message, /T-9 has no earlier session to ask/);
  assert.deepStrictEqual([r.seen.runs.length, r.seen.spent.length, r.seen.notes.length], [0, 0, 0]);
});

test('a session whose folder or transcript is gone says so, and is not counted', async () => {
  const r = rig({ has: () => false });
  const [status, body] = await r.go();
  assert.strictEqual(status, 409);
  assert.match(body.message, /is gone/);
  assert.deepStrictEqual([r.seen.runs.length, r.seen.spent.length], [0, 0]);
});

test('the newest Dev session of the ticket is forked, read only, in its own folder, and the question goes in on stdin', async () => {
  const r = rig();
  const [status] = await r.go();
  assert.strictEqual(status, 200);
  const [run] = r.seen.runs;
  assert.strictEqual(run.cwd, '/work/new');
  assert.deepStrictEqual(run.argv.slice(0, 4), ['--fork-session', '--resume', ID, '-p']);
  const at = (flag) => run.argv[run.argv.indexOf(flag) + 1];
  assert.strictEqual(at('--tools'), 'Read,Grep,Glob');
  for (const t of ['Edit', 'Write', 'Bash']) assert.ok(at('--disallowedTools').split(',').includes(t), t);
  assert.strictEqual(at('--permission-mode'), 'dontAsk');
  assert.ok(!run.argv.some((a) => a.includes('Why no retry')));
  assert.match(run.input, /read only[\s\S]*Why no retry\?$/);
  assert.match(r.seen.notes[0], /^Answer from a read-only fork of the earlier session on this ticket, to «Why no retry\?»: Because the relay retries already\.$/);
});

test('the answer is cleaned of control and hidden characters and cut to the cap, and the note fits a note', async () => {
  const dirty = 'a\u0000b‮c​d\nline two\u0007';
  const one = rig({ runner: async () => ({ code: 0, out: out(dirty), err: '' }) });
  await one.go();
  assert.match(one.seen.notes[0], /: abcd\nline two$/);
  const long = rig({ runner: async () => ({ code: 0, out: out('x'.repeat(5000)), err: '' }), question: 'q'.repeat(900) });
  await long.go();
  const note = long.seen.notes[0];
  assert.ok(note.includes('(cut: the answer was longer than ' + ask.MAX_ANSWER + ' characters)'));
  assert.ok(note.length <= 2000, String(note.length));
  assert.strictEqual(ask.cap('y'.repeat(ask.MAX_ANSWER)).length, ask.MAX_ANSWER);
  assert.strictEqual(ask.cap('y'.repeat(ask.MAX_ANSWER + 1)).length, ask.MAX_ANSWER);
});

test('the cap on asks holds: the ask after the last one is refused and starts nothing', async () => {
  const r = rig();
  for (let i = 0; i < ask.MAX_ASKS; i++) assert.strictEqual((await r.go())[0], 200);
  const [status, body] = await r.go();
  assert.strictEqual(status, 409);
  assert.strictEqual(body.error, 'asks_full');
  assert.strictEqual(r.seen.runs.length, ask.MAX_ASKS);
  assert.strictEqual(r.seen.notes.length, ask.MAX_ASKS);
});

test('a question is one line of a limited size, and an empty one is refused', async () => {
  assert.strictEqual((await rig({ question: '  \n ' }).go())[1].error, 'bad_question');
  assert.strictEqual((await rig({ question: 'q'.repeat(ask.MAX_QUESTION + 1) }).go())[1].error, 'bad_question');
  const r = rig({ question: 'one\n\ntwo\u0000' });
  await r.go();
  assert.match(r.seen.runs[0].input, /one two$/);
});

test('the spend of each ask is counted from the fork\'s own usage, not the history modelUsage holds, with its model', async () => {
  const r = rig();
  await r.go();
  assert.deepStrictEqual(r.seen.spent.map((s) => [s.ticket, s.session, s.tokens]), [['T-1', 'fork-1', { input: 10, cacheWrite: 40, cacheRead: 300, output: 20 }]]);
  assert.deepStrictEqual(Object.keys(r.seen.spent[0].models), ['claude-opus-5-5']);
});

test('a run that failed before it used anything counts as an ask with no tokens', async () => {
  const r = rig({ runner: async () => ({ code: 0, out: out('Not logged in', { is_error: true, usage: { input_tokens: 0, output_tokens: 0 } }), err: '' }) });
  assert.strictEqual((await r.go())[0], 502);
  assert.deepStrictEqual([r.seen.spent[0].tokens, r.seen.spent[0].models], [{ input: 0, cacheWrite: 0, cacheRead: 0, output: 0 }, {}]);
});

test('an ask that gives no answer is still counted, adds no note, and says how many asks are left', async () => {
  for (const bad of [{ code: 1, out: '', err: 'boom' }, { code: 0, out: 'not json', err: '' }, { code: 0, out: out('', { is_error: true }), err: '' }]) {
    const r = rig({ runner: async () => bad });
    const [status, body] = await r.go();
    assert.strictEqual(status, 502);
    assert.strictEqual(body.error, 'no_answer');
    assert.match(body.message, /still counts: T-1 has 2 left/);
    assert.deepStrictEqual([r.seen.spent.length, r.seen.notes.length], [1, 0]);
  }
});

test('a second ask on a ticket waits until the first is done, and a failed run frees the ticket', async () => {
  let release;
  const first = rig({ runner: () => new Promise((res) => { release = () => res({ code: 0, out: out('Yes.'), err: '' }); }) });
  const running = first.go();
  const second = await rig().go();
  assert.strictEqual(second[1].error, 'asking');
  release();
  assert.strictEqual((await running)[0], 200);
  const broken = rig({ runner: async () => { throw new Error('spawn failed'); } });
  await assert.rejects(broken.go(), /spawn failed/);
  assert.strictEqual((await rig().go())[0], 200);
});

test('each ask is a spend row of role ask on its ticket, counted, and shown in the spend numbers', () => {
  const store = plan.blank();
  const tokens = { input: 10, cacheWrite: 40, cacheRead: 300, output: 20 };
  assert.strictEqual(plan.asksOf(store, 'T-1'), 0);
  assert.ok(plan.noteAsk(store, 'T-1', 'fork-1', NOW, tokens, {}));
  assert.ok(plan.noteAsk(store, 'T-1', 'fork-2', NOW, tokens, {}));
  assert.ok(plan.noteAsk(store, 'T-2', 'fork-3', NOW, tokens, {}));
  assert.deepStrictEqual([plan.asksOf(store, 'T-1'), plan.asksOf(store, 'T-2'), plan.asksOf(store, 'T-3')], [2, 1, 0]);
  const spend = plan.build({ now: NOW, range: '1d', spend: store.spend, hands: [], events: [], desks: [], room: [], reviews: [], pm: [], skills: [], findings: [], wakes: [], refused: [], leftovers: [], traces: [], tasks: [], jams: [], updates: [], reds: [] } as any).spend;
  assert.deepStrictEqual([spend.roles.ask.sessions, spend.roles.ask.tokens, spend.roles.dev.sessions], [3, 1110, 0]);
});

test('a session may ask, but not a reviewer, the manager, the COO or the security officer', () => {
  const route = '/tickets/T-1/ask';
  assert.ok(tokenReaches({ role: 'dev' }, 'POST', route));
  assert.ok(tokenReaches({ lead: true, role: 'lead' }, 'POST', route));
  assert.ok(tokenReaches({ role: 'pm' }, 'POST', route));
  for (const agent of [{ role: 'reviewer' }, { role: 'dev', reviewOf: 'https://github.com/o/r/pull/1' }, { role: 'manager' }, { role: 'coo' }, { role: 'security' }]) assert.ok(!tokenReaches(agent, 'POST', route), JSON.stringify(agent));
  assert.ok(!tokenReaches({ role: 'dev' }, 'GET', route));
});

test('the route: a ticket with no earlier session answers 409 no_session, and a reviewer gets 401', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const ticket = (await R.call('POST', '/tickets', { title: 'Never started', repo, body: 'Words.', priority: 'high' })).body.ticket;
  const none = await R.call('POST', '/tickets/' + ticket.id + '/ask', { question: 'Why?' });
  assert.strictEqual(none.status, 409, JSON.stringify(none.body));
  assert.strictEqual(none.body.error, 'no_session');
  const started = await R.call('POST', '/terminals', { cwd: repo, role: 'reviewer', pr: 'https://github.com/o/r/pull/7', title: 'Review' });
  const reviewer = started.body;
  const token = { 'X-Office-Token': await H.until(() => { try { return H.sessionToken(reviewer.sessionId); } catch (e) { return null; } }, 'the token') };
  assert.strictEqual((await R.call('POST', '/tickets/' + ticket.id + '/ask', { question: 'Why?' }, token)).status, 401);
  assert.deepStrictEqual((await R.call('GET', '/tickets/' + ticket.id)).body.ticket.notes, []);
  const worker = (await R.call('POST', '/terminals', { cwd: repo, title: 'Fix it' })).body;
  const workerT = await H.until(() => { try { return H.sessionToken(worker.sessionId); } catch (e) { return null; } }, 'the token');
  const env = { ...process.env, OFFICE_TICKET_URL: R.base + '/tickets', OFFICE_TICKET_TOKEN: workerT };
  const run = (args) => spawnSync(H.bun(), [path.join(import.meta.dirname, '..', 'ticket.ts'), ...args], { env, encoding: 'utf8' });
  const said = run(['ask', ticket.id, 'Why?']);
  assert.strictEqual(said.status, 1);
  assert.match(said.stderr, new RegExp(ticket.id + ' has no earlier session to ask'));
  assert.strictEqual(run(['ask', ticket.id]).status, 1);
  assert.strictEqual(run(['ask', ticket.id, 'one', 'two']).status, 1);
});
