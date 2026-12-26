// The start check through a real relay: with no git identity in the checkout Autopilot starts nothing, its idle line and Needs you
// name the check, and one jam is logged; with an identity set the same ticket starts and the item goes. A hand start is refused the same way.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import { relay, makeRepo, until } from './helpers.ts';

const NONE = { GIT_CONFIG_COUNT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', RELAY_AUTOPILOT_TICK_MS: '200', RELAY_START_CHECK_REMOTE: '1', GIT_AUTHOR_NAME: '', GIT_AUTHOR_EMAIL: '', GIT_COMMITTER_NAME: '', GIT_COMMITTER_EMAIL: '' };

async function office(t) {
  const R = await relay(NONE);
  t.after(() => R.stop());
  const repo = makeRepo(R.home);
  execFileSync('git', ['config', '--unset', 'user.name'], { cwd: repo });
  execFileSync('git', ['config', '--unset', 'user.email'], { cwd: repo });
  const made = await R.call('POST', '/tickets', { title: 'Next work', body: 'Do it.', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  return { R, repo, count: async () => (await R.call('GET', '/tasks')).body.tasks.length };
}
const items = async (R) => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'start-check');

test('no identity: Autopilot starts nothing and names the check, with one item and one jam; with an identity it starts and the item goes', async (t) => {
  const { R, repo, count } = await office(t);
  await R.call('POST', '/autopilot', { on: true });
  const idle = await until(async () => /identity check failed/.test((await R.call('GET', '/autopilot')).body.idle || '') && (await R.call('GET', '/autopilot')).body.idle, 'the idle line');
  assert.match(idle, /git has no user\.name and user\.email/);
  const shown = await until(async () => { const i = await items(R); return i.length ? i : null; }, 'the Needs you item');
  assert.strictEqual(shown.length, 1);
  assert.match(shown[0].line, /identity check failed/);
  assert.strictEqual(await count(), 0, 'nothing started');
  const jams = (await R.call('GET', '/jams')).body.jams.filter((j) => /^start-check: /.test(j.fix || ''));
  assert.strictEqual(jams.length, 1);
  execFileSync('git', ['config', 'user.name', 'Ada'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'ada@example.com'], { cwd: repo });
  await until(async () => (await count()) === 1, 'Autopilot to start the ticket');
  assert.deepStrictEqual(await items(R), []);
});

test('a Dev started by hand in a checkout with no identity is refused with start_check, and with one it is made', async (t) => {
  const { R, repo, count } = await office(t);
  const refused = await R.call('POST', '/tasks', { title: 'By hand', repo });
  assert.strictEqual(refused.status, 409, JSON.stringify(refused.body));
  assert.strictEqual(refused.body.error, 'start_check');
  assert.match(refused.body.message, /identity check failed/);
  assert.strictEqual(await count(), 0);
  execFileSync('git', ['config', 'user.name', 'Ada'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 'ada@example.com'], { cwd: repo });
  const made = await R.call('POST', '/tasks', { title: 'By hand', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
});
