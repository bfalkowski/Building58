// Through a real relay: a Dev whose hook events (built by the real hook, relay/office-hook.ts) show the same call failing
// 3 times in a row raises spinning for the Lead after the third failure, and not after the second. A different call ends it.
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';
import { summarize } from '../office-hook.ts';

test('the third failure of the same call raises spinning, the second does not', async (t) => {
  const R = await relay({});
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const dev = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const sid = dev.sessionId.slice(0, 12);
  const fail = (command) => R.hook(summarize({ hook_event_name: 'PostToolUseFailure', session_id: sid, tool_name: 'Bash', tool_input: { command }, error: 'Exit code 1' }));
  const spun = () => R.output().includes('Stuck, spinning:');
  await fail('false one'); await fail('false one');
  assert.ok(!spun(), 'two failures do not raise it');
  await fail('false one');
  await until(spun, 'spinning after the third failure');
  console.log(R.output().split('\n').filter((l) => l.includes('Stuck, spinning')).join('\n'));
});
