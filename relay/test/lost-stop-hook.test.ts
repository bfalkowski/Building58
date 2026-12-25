// Ticket 1850: two Devs finished a turn at 01:04 UTC and the relay kept them at working for 15 hours. A Stop
// hook that timed out while the relay was busy waits in hook-queue.jsonl, and an idle session sends no
// hook that would make the relay read it. The relay now watches the folder (hook-queue.ts watch). Marking a
// silent session idle at its prompt, and not handing it over, is ticket 1852.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as queue from '../hook-queue.ts';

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

