// The cgroup setting through a real relay and its host, with a fake claude and a made-up cgroup folder:
// the Dev's session gets its folder with the limits from Settings, Health lists it, a session the system
// ended for memory leaves a reason on its task, and with the setting off no folder is made.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

function fakeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cgw-'));
  for (const [n, v] of Object.entries({ 'cgroup.controllers': 'cpu memory', 'cgroup.procs': '', 'cgroup.subtree_control': '' })) fs.writeFileSync(path.join(root, n), v);
  return root;
}
const devOf = async (R, repo, title) => {
  const made = await R.call('POST', '/tasks', { title, brief: 'Do it', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  return made.body.task;
};

test('with the setting on, a session killed for memory leaves a reason on its task and Health shows its folder', async (t) => {
  const root = fakeRoot();
  const R = await relay({ RELAY_SESSION_CGROUP: '1', RELAY_SESSION_MEMORY_MB: '300', RELAY_SESSION_CPU_WEIGHT: '70', ROOM_SESSION_CGROUP_DIR: root });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(root, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);
  const task = await devOf(R, repo, 'Eat memory');
  const id = task.worker.terminal, dir = path.join(root, 'sessions', id);
  await until(() => fs.existsSync(path.join(dir, 'memory.max')), 'the session\'s folder');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'memory.max'), 'utf8'), String(300 * 1048576));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'cpu.weight'), 'utf8'), '70');
  const health = (await R.call('GET', '/metrics?range=1d')).body.health.cgroups;
  assert.deepStrictEqual([health.enabled, health.ready], [true, true]);
  assert.ok(health.sessions.some((s) => s.id === id), 'Health lists the session');
  fs.writeFileSync(path.join(dir, 'memory.events'), 'oom_kill 1\n');
  await R.call('POST', '/terminals/' + id + '/stop', {});
  const note = await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.history.find((x) => x.type === 'note' && /hit its memory limit of 300 MB/.test(x.note || '')), 'the reason on the task');
  assert.ok(note);
});

test('with the setting off, which is the default, no folder is made', async (t) => {
  const root = fakeRoot();
  const R = await relay({ ROOM_SESSION_CGROUP_DIR: root });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(root, { recursive: true, force: true }); });
  const task = await devOf(R, makeRepo(R.home), 'Plain');
  await until(async () => (await R.call('GET', '/terminals')).body.terminals.some((x) => x.id === task.worker.terminal), 'the session');
  assert.ok(!fs.existsSync(path.join(root, 'sessions')));
  assert.ok(!fs.existsSync(path.join(root, 'room')));
  const health = (await R.call('GET', '/metrics?range=1d')).body.health.cgroups;
  assert.deepStrictEqual([health.enabled, health.ready, health.sessions], [false, false, []]);
});

test('a session that gets no cgroup says so on its task, not only in its terminal', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cgw-'));
  fs.writeFileSync(path.join(root, 'cgroup.controllers'), 'io');
  const R = await relay({ RELAY_SESSION_CGROUP: '1', ROOM_SESSION_CGROUP_DIR: root });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(root, { recursive: true, force: true }); });
  const task = await devOf(R, makeRepo(R.home), 'No limit');
  const note = await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.history.find((x) => x.type === 'note' && /no memory or CPU limit/.test(x.note || '')), 'the note on the task');
  assert.match(note.note, /no cpu or memory controller/);
});
