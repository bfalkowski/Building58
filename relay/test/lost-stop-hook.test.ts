// Ticket 1850: two Devs finished a turn at 01:04 UTC and the relay kept them at working for 15 hours. A Stop
// hook that timed out while the relay was busy waits in hook-queue.jsonl, and an idle session sends no
// hook that would make the relay read it. The relay now watches the folder (hook-queue.ts watch). And a
// silent session that sits at its empty prompt is idle, not a hand-over (terminal.atIdlePrompt).
// The hook-free fallback that marks such a session idle is ticket 1852.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as queue from '../hook-queue.ts';
import { atIdlePrompt } from '../terminal.ts';

const stop = { to: 'http://127.0.0.1:1/channels/c/commands', auth: queue.hash('t'), event: { at: Number.MAX_SAFE_INTEGER, hook_event_name: 'Stop', session_id: 'abc' } };

test('a hook queued while the relay runs is taken at once, and a folder with no queue stays quiet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-q-'));
  const seen = [];
  let wake;
  const heard = new Promise((r) => { wake = r; });
  const close = queue.watch(dir, () => { seen.push(queue.take(dir)); wake(); });
  try {
    fs.writeFileSync(path.join(dir, 'other.txt'), 'x');
    assert.deepEqual(seen, [], 'a file that is not the queue is ignored');
    queue.append(dir, stop);
    await heard;
    assert.equal(seen.length >= 1 && seen[0].length, 1);
    assert.equal(seen[0][0].event.hook_event_name, 'Stop');
  } finally { close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a queue already there when the watch starts is taken', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-q-'));
  queue.append(dir, stop);
  let n = 0;
  const close = queue.watch(dir, () => { n++; queue.take(dir); });
  close();
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(n, 1);
});

const desk = (shown, extra = {}) => Object.assign({ shown, drafting: false, exited: false, stopped: false, hiddenAt: 0, shownAt: 1 }, extra);
test('an empty prompt is idle; a turn running, a draft and a menu are not', () => {
  assert.equal(atIdlePrompt(desk('✻ Worked for 4m\n\n╭────╮\n│ > │\n╰────╯\n? for shortcuts')), true);
  assert.equal(atIdlePrompt(desk('✻ Thinking… (12s · esc to interrupt)\n│ > │')), false);
  assert.equal(atIdlePrompt(desk('│ > │', { drafting: true })), false);
  assert.equal(atIdlePrompt(desk('Do you want to proceed?\n❯ 1. Yes\n  2. No\nEnter to confirm · Esc to cancel')), false);
  assert.equal(atIdlePrompt(desk('│ > │', { exited: true })), false);
  assert.equal(atIdlePrompt(null), false);
});
