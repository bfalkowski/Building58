// Open subagents (relay/subagents.ts): a session with one open counts as busy for liveness, the way a
// running job does. Only SubagentStop closes one, a silent one times out, and the set survives a
// restart because it is saved with the session. The path to a subagent's transcript is made in one place.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { livenessOf } from '../liveness.ts';
import * as subagents from '../subagents.ts';

const now = Date.parse('2026-12-15T12:00:00.000Z'), min = 60 * 1000, STALL = 30 * min;
const PARENT = '/home/u/.claude/projects/-repo/3f2c1d9e-0000-4000-8000-000000000000.jsonl';
const session = (over?) => Object.assign({ exited: false, stopped: false, state: 'idle', lastActAt: now - 5 * min, lastOutAt: now - 5 * min, stuck: null, jobs: null }, over);
const start = (t, id, at, extra?) => subagents.noteStart(t, Object.assign({ agent_id: id, agent_type: 'Explore', transcript_path: PARENT }, extra), at);
const of = (t, at = now) => livenessOf(t, at, STALL);
const noFile = () => { subagents.useStat(() => null); };
test.beforeEach(noFile);
test.after(() => subagents.useStat(null));

test('the transcript of a subagent is under the session\'s own, from one function', () => {
  assert.strictEqual(subagents.transcriptOf(PARENT, 'a1b2'), '/home/u/.claude/projects/-repo/3f2c1d9e-0000-4000-8000-000000000000/subagents/agent-a1b2.jsonl');
  assert.strictEqual(subagents.transcriptOf('relative/x.jsonl', 'a1b2'), null);
  assert.strictEqual(subagents.transcriptOf(PARENT, '../evil'), null);
  assert.strictEqual(subagents.transcriptOf(undefined, 'a1b2'), null);
});

test('a session with an open subagent is busy, and idle once SubagentStop arrives', () => {
  const t = session();
  assert.strictEqual(of(t).state, 'idle');
  start(t, 'a1', now - min);
  assert.strictEqual(of(t).state, 'job', 'its turn ended, a subagent still runs');
  assert.deepStrictEqual(Object.keys(t.subagents), ['a1']);
  assert.strictEqual(subagents.noteStop(t, { agent_id: 'a1' }), true);
  assert.strictEqual(of(t).state, 'idle');
  assert.strictEqual(subagents.noteStop(t, { agent_id: 'a1' }), false, 'a second stop changes nothing');
});

test('in a turn whose hooks went silent past the stall time, an open subagent keeps it working, not quiet or stuck', () => {
  const t = session({ state: 'working', lastActAt: now - 50 * min, lastOutAt: now - 50 * min });
  assert.strictEqual(of(t).state, 'stuck');
  start(t, 'a1', now - 2 * min);
  assert.strictEqual(of(t).state, 'working');
  subagents.noteStop(t, { agent_id: 'a1' });
  assert.strictEqual(of(t).state, 'stuck', 'the stall counts again once it is closed');
});

test('two open subagents are counted by agent_id, and closing one leaves the other', () => {
  const t = session();
  start(t, 'a1', now - min); start(t, 'a2', now - min); start(t, 'a1', now - min);
  assert.strictEqual(subagents.liveCount(t, now), 2);
  subagents.noteStop(t, { agent_id: 'a2' });
  assert.strictEqual(subagents.liveCount(t, now), 1);
  assert.strictEqual(of(t).state, 'job');
});

test('a background Agent call stays open after its PostToolUse: only SubagentStop closes it', () => {
  const t = session({ state: 'working' });
  start(t, 'bg1', now - 10 * min);
  // The parent's PostToolUse for the Agent call carries no agent_id of the subagent, and the relay
  // (relay/terminal.ts noteHook) never closes one from it. Activity from other agent ids does not either.
  subagents.noteActivity(t, { agent_id: 'other' }, now);
  assert.strictEqual(subagents.liveCount(t, now), 1);
  t.state = 'idle';
  assert.strictEqual(of(t).state, 'job', 'the parent\'s turn ended and the subagent still runs');
});

test('a silent subagent times out: no hook and no growth for the setting, then the session is idle', () => {
  const t = session();
  start(t, 'a1', now - 29 * min);
  assert.strictEqual(of(t).state, 'job');
  assert.strictEqual(of(t, now + 2 * min).state, 'idle', 'past the silence time with no sign of life');
  assert.deepStrictEqual(subagents.openOf(t), ['a1'], 'still kept, only not counted');
});

test('a hook from the subagent, or its transcript growing, keeps it alive', () => {
  const t = session();
  start(t, 'a1', now - 40 * min);
  assert.strictEqual(of(t).state, 'idle');
  subagents.noteActivity(t, { agent_id: 'a1' }, now - min);
  assert.strictEqual(of(t).state, 'job', 'a hook with its agent_id');
  const u = session();
  start(u, 'a2', now - 90 * min);
  assert.strictEqual(of(u).state, 'idle');
  subagents.useStat((file) => (file === subagents.transcriptOf(PARENT, 'a2') ? now - min : null));
  assert.strictEqual(of(u).state, 'job', 'its transcript grew a minute ago');
});

test('the same subagents after a restart: they are saved with the session and read back', () => {
  const t = session();
  start(t, 'a1', now - min); start(t, 'a2', now - 2 * min);
  const saved = JSON.parse(JSON.stringify({ subagents: t.subagents }));
  const back = session(saved);
  assert.deepStrictEqual(back.subagents, t.subagents);
  assert.strictEqual(subagents.liveCount(back, now), subagents.liveCount(t, now));
  assert.strictEqual(of(back).state, 'job');
});

test('SessionEnd and a new session id drop them all', () => {
  const t = session();
  start(t, 'a1', now);
  subagents.clear(t);
  assert.strictEqual(subagents.liveCount(t, now), 0);
});

test('a real transcript that grows is read with fs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-'));
  try {
    const parent = path.join(dir, 's.jsonl');
    const file = subagents.transcriptOf(parent, 'a1');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{}\n');
    subagents.useStat(null);
    const t = session();
    start(t, 'a1', 0, { transcript_path: parent });
    assert.strictEqual(subagents.liveCount(t, Date.now()), 1, 'the file was written just now');
    assert.strictEqual(subagents.liveCount(t, Date.now() + 40 * min), 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the header block says an interrupt of the parent sends no SubagentStop', async () => {
  const fs = await import('node:fs');
  const head = fs.readFileSync(new URL('../subagents.ts', import.meta.url), 'utf8').split('\nimport')[0];
  assert.match(head, /interrupt of the parent/);
  assert.match(head, /no SubagentStop/);
});
