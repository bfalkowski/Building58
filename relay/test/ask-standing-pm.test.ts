// Ask the PM (relay/tickets.ts, askPm): with a standing PM seated, the idea goes to that PM and no
// second PM starts. With none seated, a PM starts for the idea.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
const { relay, makeRepo, until } = require('./helpers.ts');

const CHANNEL = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'world.json'), 'utf8')).channel;
const roomCall = async (R, method, p, body?) => {
  const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + p, { method, headers: { Authorization: 'Bearer test-key', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  return { status: r.status, body: await r.json() };
};

const screenOf = async (R, id) => {
  const ctl = new AbortController();
  const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + '/terminals/' + id + '/stream', { headers: { Authorization: 'Bearer test-key' }, signal: ctl.signal });
  let text = '';
  const reader = r.body.getReader(), dec = new TextDecoder();
  setTimeout(() => ctl.abort(), 300);
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch (e) { /* cut off on purpose */ }
  return [...text.matchAll(/event: out\ndata: "([^"]+)"/g)].map((m) => Buffer.from(m[1], 'base64').toString()).join('');
};
const hook = (R, event) => roomCall(R, 'POST', '/commands', { action: 'hook', wait: false, event });
const running = async (R) => (await roomCall(R, 'GET', '/terminals')).body.terminals.filter((x) => x.running && x.role === 'pm');

test('Ask the PM gives the idea to the standing PM and starts no second PM', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const [seat] = await until(async () => { const l = (await running(R)).filter((x) => x.standing); return l.length && l; }, 'the standing PM');
  await until(async () => (await screenOf(R, seat.id)).includes('GOT[You are the product manager'), 'the standing brief');
  const r = await roomCall(R, 'POST', '/tickets/ask', { idea: 'A radio', repo });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.terminal, seat.id, 'the answer names the standing PM');
  const turn = async () => { await hook(R, { hook_event_name: 'UserPromptSubmit', session_id: seat.sessionId }); await hook(R, { hook_event_name: 'Stop', session_id: seat.sessionId }); };
  assert.ok(!(await screenOf(R, seat.id)).includes('The idea: A radio'), 'the idea waits behind the standing brief');
  let answered = 0;
  const screen = await until(async () => { const s = await screenOf(R, seat.id); const typed = (s.match(/GOT\[/g) || []).length; if (typed > answered) { answered = typed; await turn(); } return /GOT\[[^\]\r\n]*A radio\]/.test(s) && s; }, 'the idea');
  assert.match(screen, /new idea[\s\S]*Triage[\s\S]*What to build[\s\S]*The idea: A radio/);
  assert.ok(screen.includes('the repo at ' + repo), 'the text names the repo it is for');
  assert.strictEqual((await running(R)).length, 1, 'still one PM');
});

test('two ideas asked in a row both reach the standing PM, each once', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const [seat] = await until(async () => { const l = (await running(R)).filter((x) => x.standing); return l.length && l; }, 'the standing PM');
  const sid = seat.sessionId;
  const turn = async () => { await hook(R, { hook_event_name: 'UserPromptSubmit', session_id: sid }); await hook(R, { hook_event_name: 'Stop', session_id: sid }); };
  assert.strictEqual((await roomCall(R, 'POST', '/tickets/ask', { idea: 'A radio', repo })).body.terminal, seat.id);
  assert.strictEqual((await roomCall(R, 'POST', '/tickets/ask', { idea: 'A clock', repo })).body.terminal, seat.id);
  const got = (screen, idea) => (screen.match(new RegExp('GOT\\[[^\\]]*The idea: ' + idea + '\\]', 'g')) || []).length;
  const seen = async () => { const s = await screenOf(R, seat.id); return { s, radio: got(s, 'A radio'), clock: got(s, 'A clock') }; };
  let answered = 0;
  const screen = await until(async () => { const v = await seen(); const typed = (v.s.match(/GOT\[/g) || []).length; if (typed > answered) { answered = typed; await turn(); } return v.radio && v.clock && v.s; }, 'both ideas', 150).catch(async (e) => {
    const v = await seen();
    throw new Error(e.message + ': radio on screen ' + v.radio + ' times, clock ' + v.clock + ' times; waiting for the PM seat: ' + JSON.stringify((await roomCall(R, 'GET', '/needs-you')).body) + '; screen: ' + JSON.stringify(v.s.slice(-1500)));
  });
  assert.strictEqual(got(screen, 'A radio'), 1, 'the first idea went in once');
  assert.strictEqual(got(screen, 'A clock'), 1, 'the second idea went in once');
  assert.strictEqual((await running(R)).length, 1, 'still one PM');
});

test('Ask the PM starts a PM for the idea when no standing PM sits', async (t) => {
  const R = await relay();
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const r = await roomCall(R, 'POST', '/tickets/ask', { idea: 'A radio', repo });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const pms = await running(R);
  assert.strictEqual(pms.length, 1);
  assert.strictEqual(pms[0].id, r.body.terminal);
  assert.strictEqual(pms[0].standing, false);
});

test('an idea the standing PM never got is told on the chat board', async (t) => {
  const R = await relay({ RELAY_PM_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const [seat] = await until(async () => { const l = (await running(R)).filter((x) => x.standing); return l.length && l; }, 'the standing PM');
  await until(async () => (await screenOf(R, seat.id)).includes('GOT[You are the product manager'), 'the standing brief');
  assert.strictEqual((await roomCall(R, 'POST', '/tickets/ask', { idea: 'A radio', repo })).status, 201);
  await roomCall(R, 'POST', '/terminals/' + seat.id + '/stop');
  await until(async () => ((await roomCall(R, 'GET', '/chat/office')).body.posts || []).some((p) => /did not get the idea "A radio": the PM ended first/.test(p.text)), 'the post on the chat board');
});
