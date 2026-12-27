// 622: On 2026-11-28 nine tasks sat in Building with no Dev for 10 to 43 minutes. A Dev that ended before it
// opened a PR kept its task in a slot until the stall time, and then Autopilot handed the task to the
// person without trying to bring the Dev back. Now Autopilot brings the Dev back at once, and when it
// cannot or the Dev keeps ending, the task goes to the person at once, which frees the slot.
import fs from 'fs';
import { execFileSync } from 'child_process';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, removeDir, until } from './helpers.ts';

const NEVER_STALLS_MS = 600000;

async function office(t, work = false) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: String(NEVER_STALLS_MS), RELAY_WIP_LIMIT: '2' });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home);
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const say = (s, event) => R.hook({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) });
  const ticket = (await R.call('POST', '/tickets', { title: 'Build it', repo })).body.ticket;
  await R.call('POST', '/autopilot', { on: true, only: [ticket.id] });
  const task = await until(async () => (await tasks())[0], 'the task');
  const workerOf = async () => {
    const id = ((await tasks())[0].worker || {}).terminal;
    return (await terminals()).find((y) => y.id === id);
  };
  const dev = await until(workerOf, 'its Dev');
  await until(async () => /GOT\[Your task is to build/.test(await R.screen(dev.id)), 'the brief');
  await say(dev, 'UserPromptSubmit');
  await until(async () => (await tasks())[0].history.some((h) => h.type === 'briefed'), 'the brief to land');
  if (work) execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'work'], { cwd: task.worktree });
  const stopIt = async () => {
    const cur = await workerOf();
    await R.call('POST', '/terminals/' + cur.id + '/input', { data: '/exit\r' });
    await until(async () => !(await terminals()).some((y) => y.id === cur.id), 'the Dev to end');
    return cur;
  };
  const personStops = async () => {
    const cur = await workerOf();
    await R.call('POST', '/terminals/' + cur.id + '/stop', {});
    await until(async () => !(await terminals()).some((y) => y.id === cur.id), 'the Dev to stop');
    return cur;
  };
  return { R, task, tasks, terminals, workerOf, stopIt, personStops };
}

test('a Dev that ends with no PR but with a commit is brought back at once, and its task stays in Building', async (t) => {
  const o = await office(t, true);
  const first = await o.stopIt();
  const back = await until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== first.id && (await o.workerOf()) && y; }, 'the Dev back');
  assert.strictEqual(back.state, 'building');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'), JSON.stringify(back.history));
  const notes = (await o.R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  assert.ok(notes.some((n) => /its Dev ended with no PR, so Autopilot brought it back/.test(n)), JSON.stringify(notes));
  const saved = () => { try { return JSON.stringify(JSON.parse(fs.readFileSync(path.join(o.R.home, '.office-world', 'deliveries.json'), 'utf8'))); } catch (e) { return ''; } };
  await until(async () => saved().includes('autopilot-revive ' + back.id) || /GOT\[Your session ended before you opened a PR, and Autopilot brought you back/.test(await o.R.screen(back.worker.terminal)), 'the saved message');
});

test('a Dev that keeps ending with no PR is not brought back forever: the task goes to the person, and the slot is free', async (t) => {
  const o = await office(t, true);
  const first = await o.stopIt();
  const second = await until(async () => { const y = await o.workerOf(); return y && y.id !== first.id && y; }, 'the Dev back once');
  await o.R.call('POST', '/terminals/' + second.id + '/input', { data: '/exit\r' });
  const third = await until(async () => { const y = await o.workerOf(); return y && y.id !== second.id && y; }, 'the Dev back twice');
  await o.R.call('POST', '/terminals/' + third.id + '/input', { data: '/exit\r' });
  const handed = await until(async () => { const y = (await o.tasks())[0]; return y.state === 'waiting_on_you' && y; }, 'the task to go to the person');
  assert.ok(handed.history.some((h) => h.type === 'moved' && h.to === 'waiting_on_you' && /Dev/.test(h.note || '')), JSON.stringify(handed.history));
});

test('a Dev that ends when its checkout is gone: the task goes to the person at once, with the reason', async (t) => {
  const o = await office(t);
  removeDir(o.task.worktree);
  await o.stopIt();
  const handed = await until(async () => { const y = (await o.tasks())[0]; return y.state === 'waiting_on_you' && y; }, 'the task to go to the person');
  assert.match(handed.history.filter((h) => h.type === 'moved').pop().note, /could not bring it back: Its checkout is gone/);
});

test('a Dev the person stopped is not brought back, and Bring back by the person still works', async (t) => {
  const o = await office(t);
  const first = await o.personStops();
  assert.strictEqual((await o.tasks())[0].devStopped, true);
  assert.ok((await o.tasks())[0].history.some((h) => h.type === 'stopped' && h.by === 'you'), 'the stop is in the task history, which relay/undone-plan.ts reads');
  await o.R.settled('tick:autopilot', { fresh: true });
  await o.R.settled('tick:autopilot', { fresh: true });
  const still = (await o.tasks())[0];
  assert.strictEqual(still.state, 'building');
  assert.ok(!still.history.some((h) => h.type === 'resumed'), JSON.stringify(still.history));
  assert.ok(!(await o.terminals()).some((y) => y.id !== first.id && !y.lead && y.task === still.id), 'no second session');
  const back = await o.R.call('POST', '/tasks/' + still.id + '/resume', {});
  assert.strictEqual(back.status, 200, JSON.stringify(back.body));
  assert.ok(!(await o.tasks())[0].devStopped);
});

test('after a relay restart the Dev is back before Autopilot looks, so no second session starts for the task', async (t) => {
  const o = await office(t);
  const dev = await o.workerOf();
  await o.R.kill();
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '50', RELAY_AUTOPILOT_STALL_MS: String(NEVER_STALLS_MS), RELAY_WIP_LIMIT: '2', RELAY_RESUME: '1' }, o.R.home);
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  await until(async () => (await R.call('GET', '/terminals')).body.terminals.find((y) => y.sessionId === dev.sessionId), 'the Dev to come back');
  const task = (await R.call('GET', '/tasks')).body.tasks[0];
  assert.ok(!task.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'), JSON.stringify(task.history));
  assert.strictEqual((await R.call('GET', '/terminals')).body.terminals.filter((y) => y.task === task.id).length, 1);
});

test('the mark that a person stopped the Dev survives a relay restart', async (t) => {
  const o = await office(t);
  await o.personStops();
  await until(async () => (await o.tasks())[0].devStopped, 'the mark');
  await o.R.kill();
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '50', RELAY_AUTOPILOT_STALL_MS: String(NEVER_STALLS_MS), RELAY_WIP_LIMIT: '2' }, o.R.home);
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  assert.strictEqual((await R.call('GET', '/tasks')).body.tasks[0].devStopped, true);
});

test('a Dev that ends with no commit and no PR: the ticket goes back to Ready and a new task starts for it (1777)', async (t) => {
  const o = await office(t);
  const first = await o.stopIt();
  const again = await until(async () => { const y = (await o.tasks())[0]; return y && y.id !== o.task.id && y; }, 'a new task for the same ticket');
  assert.strictEqual(again.ticket, o.task.ticket);
  assert.strictEqual((await o.tasks()).length, 1, 'the old task ended');
  assert.ok(!fs.existsSync(o.task.worktree), 'its checkout is removed');
  const notes = (await o.R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  assert.ok(notes.some((n) => /put the ticket back in Ready/.test(n)), JSON.stringify(notes));
  const jams = (await o.R.call('GET', '/jams')).body.jams || [];
  assert.ok(jams.some((j) => j.by === 'the relay' && j.ticket === o.task.ticket), JSON.stringify(jams));
  assert.ok(first.id);
});

test('worker controls: the same Dev that ended with no commit and no PR is brought back on its own task when its checkout holds an uncommitted file, so the ticket is not reset', async (t) => {
  const o = await office(t);
  fs.writeFileSync(path.join(o.task.worktree, 'unsaved.txt'), 'work not committed yet\n');
  const first = await o.stopIt();
  const back = await until(async () => { const y = (await o.tasks())[0]; return y.worker && y.worker.terminal !== first.id && (await o.workerOf()) && y; }, 'the Dev back');
  assert.strictEqual(back.id, o.task.id, 'the same task, not a new one');
  assert.ok(back.history.some((h) => h.type === 'resumed' && h.by === 'Autopilot'), JSON.stringify(back.history));
  assert.ok(fs.existsSync(path.join(o.task.worktree, 'unsaved.txt')), 'its checkout and file are kept');
  const notes = (await o.R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  assert.ok(!notes.some((n) => /put the ticket back in Ready/.test(n)), JSON.stringify(notes));
});
