// The second refusal of the same push opens a failure channel for the Lead (relay/failures.ts pushRefused), and the
// channel is archived when its PR is done. One refusal opens nothing (relay/push-hold.ts repeated).
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-push-channel-'));
process.env.RELAY_CHAT_FILE = path.join(dir, 'chat.json');
const failures = await import('../failures.ts');
const chat = await import('../chat.ts');
const hold = await import('../push-hold.ts');
const PR = 'https://github.com/acme/widgets/pull/7';
const rec = (tip) => ({ pr: PR, tip, why: 'commit abc1234 changes a.ts.' });

test('one refusal opens no channel, a second of the same tip opens one, and it is archived with its PR', async (t) => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const list = [rec('t1')];
  const refuse = () => { if (hold.repeated(list)) failures.pushRefused('c', PR, 'Refused twice.'); };
  refuse();
  assert.deepStrictEqual(chat.failureRooms('c'), [], 'once opens nothing');
  list.push(rec('t1'));
  refuse();
  const [room] = chat.failureRooms('c');
  assert.strictEqual(room.name, 'failure-push-hold-7');
  assert.match(room.posts.map((p) => p.text).join('\n'), /Refused twice\./);
  refuse();
  assert.strictEqual(chat.failureRooms('c').length, 1, 'a third refusal reuses the channel');
  await failures.sweep('c', { prs: [{ pr: PR, open: true, merged: false, closed: false, failed: [], green: false }], now: 1 });
  assert.strictEqual(chat.failureRooms('c').length, 1, 'open PR keeps it');
  await failures.sweep('c', { prs: [{ pr: PR, open: false, merged: true, closed: false, failed: [], green: false }], now: 1 });
  assert.strictEqual(chat.failureRooms('c').length, 0, 'merged PR archives it');
});
