// 2186 part 4 on a real relay with the fake claude: an idle Dev with a commit its remote lacks is told once through relay/idle-dev.ts,
// a second look says nothing, and a Dev at work with the same commit is told nothing.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import path from 'path';
import { relay, makeRepo, until } from './helpers.ts';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });

test('an idle Dev with an unpushed commit is told once, a working Dev is not', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '5', RELAY_IDLE_DEV_TICK_MS: '200', RELAY_IDLE_DEV_WAIT_MS: '99999999' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const bare = path.join(R.home, 'remote.git');
  git(R.home, 'init', '-q', '--bare', bare);
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', 'origin', 'main');
  const hook = async (s, event) => { await R.hook({ session_id: s.sessionId.slice(0, 12), ...event }); };
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const make = async (title) => {
    const task = (await R.call('POST', '/tasks', { title, repo })).body.task;
    const dev = (await terminals()).find((x) => x.id === task.owner.terminal);
    await until(async () => (await R.screen(dev.id)).includes('GOT['), 'the task brief');
    await hook(dev, { hook_event_name: 'UserPromptSubmit', title: '' });
    git(task.worktree, 'commit', '--allow-empty', '-qm', 'work');
    return { task, dev };
  };
  const idle = await make('Idle with work');
  const busy = await make('Busy with work');
  await hook(idle.dev, { hook_event_name: 'Stop' });
  const told = (task) => (R.output().match(new RegExp('Idle Dev: Told the Dev of ' + task.id, 'g')) || []).length;
  await until(() => told(idle.task) === 1, 'the relay to tell the idle Dev');
  assert.strictEqual(told(busy.task), 0, 'a Dev at work is not told');
  await hook(busy.dev, { hook_event_name: 'Stop' });
  await until(() => told(busy.task) === 1, 'the relay to tell the Dev once it is idle');
  assert.strictEqual(told(idle.task), 1, 'a look after that tells the first Dev nothing more');
});
