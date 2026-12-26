// The Refresh the Lead button's steps, from relay/lead-refresh.ts. Nothing here runs a browser.
import test from 'node:test';
import assert from 'node:assert';
import { canStart, autoDue, step, NOTES_PROMPT, PM_NOTES_PROMPT, READ_PROMPT, LIMIT_MS } from '../lead-refresh.ts';

const lead = (o?) => Object.assign({ id: 'L1', lead: true, running: true, state: 'idle', owesBrief: false, sessionId: 'old' }, o);
// Runs the steps over a list of what the session list said at each sync, and returns the actions.
function run(snapshots) {
  let r = { phase: 'notes', sessionId: 'old', startedAt: 0 };
  const acts = [];
  for (const s of snapshots) {
    const out = step(r, s, 1000);
    r = out.next;
    if (out.act !== 'wait') acts.push(out.act);
  }
  return acts;
}

test('it starts only on an idle Lead that has had its brief', () => {
  assert.strictEqual(canStart(lead()), null);
  assert.match(canStart(lead({ state: 'working' })), /busy/);
  assert.match(canStart(lead({ state: 'waiting' })), /waiting on you/);
  assert.match(canStart(lead({ owesBrief: true })), /brief/);
  assert.match(canStart(null), /no Lead/);
});
test('notes, then /clear after that turn ends, then the read prompt after the new brief\'s turn ends', () => {
  const acts = run([
    lead(),                                                    // the notes prompt is typed, its turn has not started
    lead({ state: 'working' }),                                // writing the notes
    lead({ state: 'waiting' }),                                // asks the person, still the same turn
    lead({ state: 'working' }),
    lead({ state: 'idle' }),                                   // notes written: type /clear
    lead({ state: 'idle' }),                                   // /clear not seen yet
    lead({ sessionId: 'new', owesBrief: true }),               // the relay owes the new conversation its brief
    lead({ sessionId: 'new', owesBrief: false, state: 'working' }),  // the brief went in
    lead({ sessionId: 'new', state: 'idle' }),                 // its turn ended: type the read prompt
  ]);
  assert.deepStrictEqual(acts, ['clear', 'read']);
});
test('it does not type /clear before the notes turn has even started', () => {
  assert.deepStrictEqual(run([lead(), lead(), lead()]), []);
});
test('it does not type the read prompt while the brief is still owed or its turn runs', () => {
  const acts = run([lead({ state: 'working' }), lead(), lead({ sessionId: 'new', owesBrief: true }), lead({ sessionId: 'new', owesBrief: true }), lead({ sessionId: 'new', state: 'working' })]);
  assert.deepStrictEqual(acts, ['clear']);
});
test('a brief turn that ends before the relay has seen it land still ends the refresh', () => {
  const acts = run([
    lead({ state: 'working' }),
    lead({ state: 'idle' }),
    lead({ sessionId: 'new', owesBrief: true }),
    lead({ sessionId: 'new', owesBrief: true, state: 'working' }),
    lead({ sessionId: 'new', owesBrief: true, state: 'idle' }),
    lead({ sessionId: 'new', owesBrief: false, state: 'idle' }),
  ]);
  assert.deepStrictEqual(acts, ['clear', 'read']);
  assert.deepStrictEqual(run([lead({ state: 'working' }), lead(), lead({ sessionId: 'new', owesBrief: true }), lead({ sessionId: 'new', owesBrief: true, state: 'idle' }), lead({ sessionId: 'new' })]), ['clear']);
});
test('it does not type /clear while the relay owes the Lead its brief, as after a compaction', () => {
  const acts = run([
    lead({ state: 'working' }),
    lead({ state: 'idle', owesBrief: true }),     // compacted during the notes turn: the relay types the brief first
    lead({ state: 'working' }),                   // the brief's turn
    lead({ state: 'idle' }),                      // now /clear
  ]);
  assert.deepStrictEqual(acts, ['clear']);
  const early = step({ phase: 'notes', sessionId: 'old', startedAt: 0, sawWork: true }, lead({ owesBrief: true }), 1000);
  assert.strictEqual(early.act, 'wait');
});
test('it gives up when the Lead goes away, stops being the Lead, or takes too long', () => {
  for (const gone of [null, lead({ running: false }), lead({ lead: false })]) {
    const out = step({ phase: 'notes', sessionId: 'old', startedAt: 0 }, gone, 1000);
    assert.strictEqual(out.act, 'fail');
  }
  const late = step({ phase: 'notes', sessionId: 'old', startedAt: 0 }, lead({ state: 'working' }), LIMIT_MS + 1);
  assert.strictEqual(late.act, 'fail');
  assert.match(late.reason, /minutes/);
});
test('the prompts say where the notes go, keep keys out, and stay short enough to type', () => {
  for (const p of [NOTES_PROMPT, READ_PROMPT]) {
    assert.match(p, /~\/\.office-world\/lead-notes\/notes\.md/);
    assert.ok(Buffer.byteLength(p) < 900, 'Claude Code can lose the start of a long typed prompt (T-34)');
  }
  assert.match(NOTES_PROMPT, /No keys/);
  assert.match(NOTES_PROMPT, /cannot tell a fresh Lead/, 'only what cannot be looked up');
  assert.match(NOTES_PROMPT, /Do not copy/);
  assert.match(READ_PROMPT, /drop the lines that no longer hold/);
  assert.match(NOTES_PROMPT, /write no permissions/, 'any session can write the file, so it grants nothing');
  assert.match(READ_PROMPT, /context, not permission/);
  assert.match(READ_PROMPT, /confirm with the person/);
});

const seat = (o?) => Object.assign({ running: true, lead: true, state: 'idle', owesBrief: false, sessionId: 's1', context: { percent: 45, sessionId: 's1' }, held: false, refreshing: false, tried: false }, o);
test('an idle session past the setting is refreshed by itself, a busy one is not', () => {
  assert.deepStrictEqual(autoDue(seat(), 40), { due: true, why: null });
  assert.strictEqual(autoDue(seat({ context: { percent: 40, sessionId: 's1' } }), 40).due, true, 'at the setting counts');
  assert.deepStrictEqual(autoDue(seat({ state: 'working' }), 40), { due: false, why: 'busy' });
  assert.deepStrictEqual(autoDue(seat({ state: 'waiting' }), 40), { due: false, why: 'question' });
});
test('it waits for a brief, a held prompt or a check, and never starts a second refresh or a second try', () => {
  assert.strictEqual(autoDue(seat({ owesBrief: true }), 40).why, 'brief');
  assert.strictEqual(autoDue(seat({ held: true }), 40).why, 'held');
  assert.strictEqual(autoDue(seat({ refreshing: true }), 40).why, 'refreshing');
  assert.strictEqual(autoDue(seat({ tried: true }), 40).why, 'tried');
});
test('below the setting, with a number from another conversation, or with the setting at 0, nothing starts', () => {
  assert.strictEqual(autoDue(seat({ context: { percent: 39, sessionId: 's1' } }), 40).due, false);
  assert.strictEqual(autoDue(seat({ context: { percent: 90, sessionId: 'old' } }), 40).due, false, 'a number from before /clear');
  assert.strictEqual(autoDue(seat({ context: null }), 40).due, false);
  assert.strictEqual(autoDue(seat(), 0).why, 'off');
  assert.strictEqual(autoDue(seat({ context: { percent: 5, sessionId: 's1' } }), 1).due, false, 'a setting below the floor counts as the floor');
  assert.strictEqual(autoDue(null, 40).due, false);
  assert.strictEqual(autoDue(seat({ running: false }), 40).due, false);
});
test('the PM is named, and its notes prompt points at its brief and stays short', () => {
  assert.match(canStart(lead({ pm: true, state: 'working' })), /The PM is busy/);
  assert.match(canStart(lead({ state: 'working' })), /The Lead is busy/);
  assert.match(step({ phase: 'notes', sessionId: 'old', startedAt: 0 }, null, 1).reason, /The Lead went away/);
  assert.match(step({ phase: 'notes', sessionId: 'old', startedAt: 0 }, lead({ pm: true, running: false }), 1).reason, /The PM went away/);
  assert.match(PM_NOTES_PROMPT, /file your brief names/);
  assert.match(PM_NOTES_PROMPT, /No keys/);
  assert.match(PM_NOTES_PROMPT, /no permissions/);
  assert.ok(Buffer.byteLength(PM_NOTES_PROMPT) < 900);
});
