'use strict';
// 622: On 2026-11-28 nine tasks sat in Building with no Dev for 10 to 43 minutes. A Dev that ended before it
// opened a PR kept its task in a slot until the stall time, and then Autopilot handed the task to the
// person without trying to bring the Dev back. Now Autopilot brings the Dev back at once, and when it
// cannot or the Dev keeps ending, the task goes to the person at once, which frees the slot.
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, removeDir, until } = require('./helpers.js');

const NEVER_STALLS_MS = 600000;

async function office(t) {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(__dirname, 'fake-gh.js'), FAKE_GH_DIR: ghDir, RELAY_AUTOPILOT_TICK_MS: '300', RELAY_AUTOPILOT_STALL_MS: String(NEVER_STALLS_MS), RELAY_WIP_LIMIT: '2' });
  t.after(async () => { await R.stop(); removeDir(ghDir); });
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
  const stopIt = async () => {
    const cur = await workerOf();
    await R.call('POST', '/terminals/' + cur.id + '/stop', {});
    await until(async () => !(await terminals()).some((y) => y.id === cur.id), 'the Dev to stop');
    return cur;
  };
  return { R, task, tasks, workerOf, stopIt };
}

test('a Dev that ends with no PR is brought back at once, and its task stays in Building', async (t) => {
  const o = await office(t);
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
  const o = await office(t);
  const first = await o.stopIt();
  const second = await until(async () => { const y = await o.workerOf(); return y && y.id !== first.id && y; }, 'the Dev back once');
  await o.R.call('POST', '/terminals/' + second.id + '/stop', {});
  const third = await until(async () => { const y = await o.workerOf(); return y && y.id !== second.id && y; }, 'the Dev back twice');
  await o.R.call('POST', '/terminals/' + third.id + '/stop', {});
  const handed = await until(async () => { const y = (await o.tasks())[0]; return y.state === 'waiting_on_you' && y; }, 'the task to go to the person');
  assert.ok(handed.history.some((h) => h.type === 'moved' && h.to === 'waiting_on_you' && /Dev/.test(h.note || '')), JSON.stringify(handed.history));
});

test('a Dev that ends when its checkout is gone: the task goes to the person at once, with the reason', async (t) => {
  const o = await office(t);
  fs.rmSync(o.task.worktree, { recursive: true, force: true });
  await o.stopIt();
  const handed = await until(async () => { const y = (await o.tasks())[0]; return y.state === 'waiting_on_you' && y; }, 'the task to go to the person');
  assert.match(handed.history.filter((h) => h.type === 'moved').pop().note, /could not bring it back: Its checkout is gone/);
});
