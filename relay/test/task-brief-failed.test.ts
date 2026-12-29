// A Dev's brief that the relay gives up on leaves nothing owed: deliver() in relay/tasks.ts sets owesTaskBrief on the
// session, and clears it when delivery says delivered or expired, so the stop verdict (relay/stop-verdict.ts) does not
// say the relay still owes it a brief. Delivery and the terminal are stand-ins that run the callback the test chooses.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-task-brief-failed-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const { fake } = await import('./fake-module.ts');
const saved: any[] = [];
const sessions = new Map<string, any>();
fake('delivery.ts', { save: (channel, d) => { saved.push(d); } });
fake('terminal.ts', { find: (channel, id) => sessions.get(id) });
const tasks = await import('../tasks.ts');
const { stopVerdict } = await import('../stop-verdict.ts');

const NOW = 1_800_000_000_000;
const brief = { typed: 'Build it.', rules: 'Rules.', lessons: ['L-1'] };
const start = () => {
  const t: Record<string, any> = { id: 'a', sessionId: 's-a', state: 'idle', spoke: false, hooked: false, drafting: false, task: 't1' };
  const task: Record<string, any> = { id: 't1', state: 'building', briefed: false, history: [] };
  sessions.set('a', t);
  saved.length = 0;
  tasks.deliver('test', task, 'a', brief);
  return { t, task };
};

test('a brief that is not delivered stops being owed, and a delivered one is marked briefed', async (c) => {
  await c.test('failed: nothing is owed, the verdict names the failed brief, and the task stays unbriefed', () => {
    const { t, task } = start();
    assert.strictEqual(t.owesTaskBrief, true, 'owed while it waits');
    assert.match(stopVerdict(t, task, NOW, null).reason, /still owes it/, 'the control: owed, so refused for that');
    saved[0].on('expired', 'the session was not ready');
    assert.strictEqual(t.owesTaskBrief, false);
    assert.strictEqual(task.briefed, false);
    assert.strictEqual(task.lessonBriefs, undefined, 'no lessons recorded for a brief that never arrived');
    assert.match(stopVerdict(t, task, NOW, null).reason, /its brief was never delivered/);
  });
  await c.test('delivered: nothing is owed and the task is briefed', () => {
    const { t, task } = start();
    saved[0].on('delivered', NOW);
    assert.strictEqual(t.owesTaskBrief, false);
    assert.strictEqual(task.briefed, true);
    assert.deepStrictEqual(task.lessonBriefs.map((b) => [b.brief, b.ids]), [['dev', ['L-1']]]);
  });
});
