// The jam ticket of the waiting-long sign (relay/manager-watch.ts fileJam): one for each hand-over reason with no mechanic row.
import test from 'node:test';
import assert from 'node:assert';
import { fileJam, chOf } from '../manager-watch.ts';

const board = (reason) => ({ tasks: [{ id: 't1', waiting: { reason } }] });
const finding = { key: 'waiting-long t1', task: 't1', repo: '/r', reason: 'T-1 has waited on you for 90 minutes.' };

test('a reason with no mechanic row files one jam, news-untold files none, and a failed filing is tried again', async () => {
  const c = chOf('jam-test');
  c.open['waiting-long t1'] = {};
  const filed = [];
  const file = async (_channel, body) => { filed.push(body); };
  assert.strictEqual(await fileJam('jam-test', c, finding, board('news-untold'), file), false);
  assert.strictEqual(filed.length, 0);
  c.open['waiting-long t1'] = {};
  assert.strictEqual(await fileJam('jam-test', c, finding, board('silent'), async () => { throw new Error('no'); }), false);
  assert.ok(!c.open['waiting-long t1'].jammed, 'a failure leaves it to try again');
  assert.strictEqual(await fileJam('jam-test', c, finding, board('silent'), file), true);
  assert.strictEqual(filed.length, 1);
  assert.match(filed[0].title, /reason silent/);
  assert.strictEqual(await fileJam('jam-test', c, finding, board('silent'), file), false);
  assert.strictEqual(filed.length, 1, 'no second jam for the same reason');
});
