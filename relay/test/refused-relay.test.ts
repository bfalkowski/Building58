// 2276 part 2 on a real relay with the fake claude: a Dev whose turn ended on a refused command gives its task the reason refused and
// one Needs you item that stays after the Dev's next prompt, a Dev whose turn ended normally gives none, and a second look adds nothing.
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

test('a refused Dev is handed over once, and comes back after a clean turn', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '5', RELAY_REFUSED_TICK_MS: '200' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const hook = async (s, event) => { await R.hook({ session_id: s.sessionId.slice(0, 12), ...event }); };
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const make = async (title) => {
    const task = (await R.call('POST', '/tasks', { title, repo })).body.task;
    const dev = (await terminals()).find((x) => x.id === task.owner.terminal);
    await until(async () => (await R.screen(dev.id)).includes('GOT['), 'the task brief');
    await hook(dev, { hook_event_name: 'UserPromptSubmit', title: '' });
    return { task, dev };
  };
  const a = await make('Refused'), b = await make('Normal');
  await hook(a.dev, { hook_event_name: 'PermissionDenied', denied: { tool: 'Bash', command: 'git push origin HEAD', reason: 'shared branch' } });
  await hook(a.dev, { hook_event_name: 'Stop' });
  await hook(b.dev, { hook_event_name: 'Stop' });

  const handed = await until(async () => (await tasks()).find((x) => x.id === a.task.id && x.state === 'waiting_on_you'), 'the refused task handed over');
  assert.strictEqual((await tasks()).find((x) => x.id === b.task.id).state, 'building', 'a normal stop gives none');
  await hook(a.dev, { hook_event_name: 'UserPromptSubmit' });
  await hook(a.dev, { hook_event_name: 'PermissionDenied', denied: { tool: 'Bash', command: 'git push origin HEAD', reason: 'shared branch' } });
  await hook(a.dev, { hook_event_name: 'Stop' });
  const items = (await R.call('GET', '/needs-you')).body.items.filter((i) => i.task === handed.id);
  assert.strictEqual(items.length, 1);
  assert.match(items[0].line, /git push origin HEAD/);
  assert.match(items[0].line, /shared branch/);
  assert.strictEqual((await R.call('GET', '/needs-you')).body.items.filter((i) => i.task === b.task.id && /refused/.test(i.line)).length, 0);

  await hook(a.dev, { hook_event_name: 'UserPromptSubmit' });
  await hook(a.dev, { hook_event_name: 'Stop' });
  await until(async () => (await tasks()).find((x) => x.id === a.task.id).state === 'building', 'the task back after a clean turn');
});
