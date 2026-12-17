// A Dev's claude starts under nice and a session with no role does not (relay/terminal.ts passes the role to relay/priority.ts).
import test from 'node:test';
import assert from 'node:assert';
import { relay, until } from './helpers.ts';

const niceOf = (screen) => Number((screen.match(/niceness: (-?\d+)/) || [])[1]);

test('a Dev start runs claude at the lower priority and a start with no role does not', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const plain = (await R.call('POST', '/terminals', { cwd: R.home })).body;
  await until(async () => (await R.screen(plain.id)).includes('niceness:'), 'the plain session to start');
  const dev = (await R.call('POST', '/terminals', { cwd: R.home, task: 'a task' })).body;
  await until(async () => (await R.screen(dev.id)).includes('niceness:'), 'the Dev to start');
  const base = niceOf(await R.screen(plain.id));
  assert.strictEqual(niceOf(await R.screen(dev.id)), Math.min(19, base + 10));
});
