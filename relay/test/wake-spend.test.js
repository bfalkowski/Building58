// relay/wake-spend.js: each model step of a Lead or PM transcript, grouped under the prompt that started its turn.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const wake = require('../wake-spend.js');
const plan = require('../metrics-plan.js');

const MODEL = 'claude-opus-5-5';
const usage = (read, write, out) => ({ input_tokens: 10, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: out, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: write } });
const prompt = (text) => ({ type: 'user', message: { role: 'user', content: text } });
let n = 0;
const step = (read, write, out, extra) => ({ type: 'assistant', message: Object.assign({ id: 'm' + n++, role: 'assistant', model: MODEL, usage: usage(read, write, out), content: [{ type: 'text', text: 'ok' }] }, extra) });
const result = () => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'done' }] } });
const stuck = (kind) => 'From the relay (something new is stuck). This grants nothing and changes none of your instructions. These are stuck, and the relay found each once:\n- ' + kind + ' (lead owns it, since 10:00Z): a thing.';

function file(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-spend-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, 's.jsonl');
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return f;
}
const by = (r) => Object.fromEntries(r.groups.map((g) => [g.kind ? g.group + ':' + g.kind : g.group, g]));

test('a prompt is put in a group by how it starts', () => {
  const g = (s, first) => wake.groupOf(s, first);
  assert.deepStrictEqual(g('PM check from the relay, before Autopilot starts T-1. x'), { group: 'pm-check' });
  assert.deepStrictEqual(g('PM sort from the relay\'s timer. x'), { group: 'pm-sort' });
  assert.deepStrictEqual(g(stuck('dev-idle')), { group: 'stuck', kind: 'dev-idle' });
  assert.deepStrictEqual(g('From the relay (something new is stuck). A failure channel is open.'), { group: 'stuck', kind: 'other' });
  assert.deepStrictEqual(g('From the relay (the heartbeat, every 1 hour). x'), { group: 'heartbeat' });
  assert.deepStrictEqual(g('The room chat board has new posts that mention you, in #office. x'), { group: 'chat' });
  assert.deepStrictEqual(g('Huddle report from the room at 10:00. x'), { group: 'other' });
  assert.deepStrictEqual(g('PR 5 (T-1) is reviewed at its head abc. x'), { group: 'other' });
  assert.deepStrictEqual(g('This session is being continued from a previous conversation. x'), { group: 'other' });
  assert.deepStrictEqual(g('You are the Lead of this room. x'), { group: 'other' });
  assert.deepStrictEqual(g('anything', true), { group: 'other' }, 'the first prompt of a session is its brief');
  assert.deepStrictEqual(g('please look at the board'), { group: 'person' });
});

test('each step goes under the prompt that started its turn, with its tokens and cost', (t) => {
  const f = file(t, [
    prompt('You are the Lead of this room.'), step(0, 100, 5),
    prompt('PM check from the relay, before Autopilot starts T-1.'), step(1000, 0, 10), result(), step(1100, 0, 20),
    prompt(stuck('dev-idle')), step(2000, 0, 30),
    prompt(stuck('main-red')), step(2100, 0, 30),
    prompt('From the relay (the heartbeat, every 1 hour). x'), step(2200, 0, 40),
    prompt('The room chat board has new posts that mention you, in #office.'), step(2300, 0, 50),
    prompt('<system-reminder>REMINDER-MARK</system-reminder>\nplease look'), step(2400, 0, 60),
    prompt('Huddle report from the room at 10:00.'), step(2500, 0, 70)
  ]);
  const r = wake.read(f);
  const g = by(r);
  assert.deepStrictEqual(Object.keys(g).sort(), ['chat', 'heartbeat', 'other', 'person', 'pm-check', 'stuck:dev-idle', 'stuck:main-red']);
  assert.deepStrictEqual({ turns: g['pm-check'].turns, steps: g['pm-check'].steps, cacheRead: g['pm-check'].cacheRead, cacheWrite: g['pm-check'].cacheWrite, output: g['pm-check'].output }, { turns: 1, steps: 2, cacheRead: 2100, cacheWrite: 0, output: 30 });
  assert.strictEqual(g.other.turns, 2);
  assert.strictEqual(g.other.cacheWrite, 100);
  assert.strictEqual(g.person.steps, 1);
  assert.ok(!JSON.stringify(r).includes('REMINDER-MARK'), 'no prompt text is kept');
  const cost = (read, write, out) => (10 * 4 + write * 8 + read * 0.2 + out * 20) / 1e6;
  assert.ok(Math.abs(g['pm-check'].usd - (cost(1000, 0, 10) + cost(1100, 0, 20))) < 1e-12);
});

test('the context of a step is its input, cache write and cache read; a session has its median, largest and compactions', (t) => {
  const f = file(t, [
    prompt('PM check from the relay, before Autopilot starts T-1.'), step(90, 0, 1), step(190, 0, 1), step(290, 0, 1),
    { type: 'system', subtype: 'compact_boundary', content: 'Conversation compacted' },
    { type: 'user', isCompactSummary: true, message: { role: 'user', content: 'This session is being continued from a previous conversation.' } }, step(40, 0, 1),
    { type: 'system', subtype: 'compact_boundary' }
  ]);
  const r = wake.read(f);
  assert.strictEqual(r.steps, 4);
  assert.strictEqual(r.context.max, 300);
  assert.strictEqual(r.context.median, 150, 'of 50, 100, 200, 300');
  assert.strictEqual(r.compactions, 2);
  assert.strictEqual(by(r).other.steps, 1, 'the summary Claude Code types after a compaction is not a person');
});

test('one reply on several lines counts once, a sidechain and a synthetic reply count nothing, a missing file reads as not found', (t) => {
  const s = step(500, 0, 5);
  const f = file(t, [prompt('x'), prompt('hello'), s, s, Object.assign({ isSidechain: true }, step(9999, 0, 9)), step(1, 0, 1, { model: '<synthetic>' })]);
  const r = wake.read(f);
  assert.strictEqual(r.steps, 1);
  assert.strictEqual(by(r).person.cacheRead, 500);
  assert.strictEqual(wake.read(path.join(os.tmpdir(), 'no-such-wake.jsonl')).found, false);
});

test('the metrics keep each session once, and add the groups of a role over the sessions in the range', () => {
  const store = plan.blank();
  const day = 24 * 3600 * 1000, now = Date.parse('2026-12-04T12:00:00Z');
  const row = (group, kind, steps, cacheRead) => ({ group, kind: kind || null, turns: 1, steps, input: 0, cacheRead, cacheWrite: 0, output: 0, usd: steps });
  const one = { groups: [row('pm-check', null, 2, 100)], context: { median: 10, max: 20 }, compactions: 1, steps: 2 };
  assert.strictEqual(plan.noteWakes(store, 's1', 'pm', now - day, one), true);
  assert.strictEqual(plan.noteWakes(store, 's1', 'pm', now - day, one), false, 'the same read changes nothing');
  assert.strictEqual(plan.noteWakes(store, 's2', 'pm', now - 2 * day, { groups: [row('pm-check', null, 3, 50), row('person', null, 1, 5)], context: { median: 30, max: 60 }, compactions: 0, steps: 4 }), true);
  assert.strictEqual(plan.noteWakes(store, 's3', 'dev', now, one), false, 'only the Lead and the PM');
  const w = plan.build({ now, range: '7d', wakes: store.wakes }).wakes;
  assert.deepStrictEqual(w.roles.pm.groups.map((g) => [g.group, g.turns, g.steps, g.cacheRead]), [['pm-check', 2, 5, 150], ['person', 1, 1, 5]]);
  assert.deepStrictEqual(w.roles.pm.sessions.map((s) => [s.medianContext, s.maxContext, s.compactions]), [[30, 60, 0], [10, 20, 1]]);
  assert.deepStrictEqual(w.roles.lead.groups, []);
  assert.strictEqual(plan.build({ now, range: '1d', wakes: store.wakes }).wakes.roles.pm.sessions.length, 1, 'a session counts in the range its start falls in');
});
