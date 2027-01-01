// The swarm on a red main (relay/swarm.ts, relay/swarm-plan.ts), run on a fake clock with no timer and no sleep: a second and a third
// Dev start 30 minutes after the fix ticket's first task, none before, and when one pull request merges the others are closed and
// their Devs stopped.
import test from 'node:test';
import assert from 'node:assert';
import { fakeClock } from './fake-clock.ts';
import * as swarm from '../swarm.ts';

const MIN = 60000;

function room() {
  const clock = fakeClock(Date.parse('2026-12-27T10:00:00Z'));
  const tasks: any[] = [{ id: 'a', state: 'building', pr: null, createdAt: new Date(clock.now()).toISOString(), swarm: null }];
  const log = { said: [] as string[], told: [] as string[], closed: [] as string[], starts: [] as number[] };
  const merged = new Set<string>();
  const waits = new Set<string>();
  const ticket = { id: '9', title: 'Main is red on one test', createdAt: 'x' };
  let refuse: any = null;
  const r: any = { green: false };
  const deps: swarm.Deps = {
    now: clock.now, channels: () => ['room'], fixes: () => (r.green ? [] : ['9']), swarmed: () => tasks.some((t) => t.swarm && t.state !== 'done') ? ['9'] : [], ticket: async () => ticket,
    group: () => [...tasks], merged: (_c, t) => merged.has(t.id),
    start: async (_c, _t, n, of) => {
      if (refuse) return [409, { message: refuse }];
      log.starts.push(n);
      tasks.push({ id: 'b' + n, state: 'building', pr: null, createdAt: new Date(clock.now()).toISOString(), swarm: { n, of } });
      return [200, {}];
    },
    waitsOnPerson: (_c, t) => waits.has(t.id),
    tell: (_c, t) => log.told.push(t.id),
    close: async (_c, t) => { log.closed.push(t.id); t.state = 'done'; },
    say: (_c, text) => log.said.push(text),
  };
  return Object.assign(r, { clock, tasks, log, merged, waits, deps, refuse: (m) => { refuse = m; } });
}

test('no Dev starts before 30 minutes, a second and a third start at 30, and none start twice', async () => {
  const r = room();
  r.clock.advance(29 * MIN);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, []);
  r.clock.advance(MIN);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, [2, 3]);
  assert.deepStrictEqual(r.log.told, ['a']);
  await swarm.pass(r.deps);
  r.clock.advance(60 * MIN);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, [2, 3]);
  assert.strictEqual(r.tasks.length, 3);
});

test('when one pull request merges the other Devs are closed and stopped, once', async () => {
  const r = room();
  r.clock.advance(31 * MIN);
  await swarm.pass(r.deps);
  r.tasks[2].pr = 'https://github.com/o/r/pull/3';
  r.tasks[0].pr = 'https://github.com/o/r/pull/1';
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.closed, []);
  r.merged.add('b3');
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.closed, ['a', 'b2']);
  assert.strictEqual(r.tasks.find((t) => t.id === 'b3').state, 'building');
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.closed, ['a', 'b2']);
  assert.strictEqual(r.log.said.filter((s) => /merged, so the relay closed/.test(s)).length, 1);
});

test('the close still happens when main has turned green, and a close that fails does not stop the others', async () => {
  const r = room();
  r.clock.advance(31 * MIN);
  await swarm.pass(r.deps);
  r.tasks[2].pr = 'https://github.com/o/r/pull/3';
  r.merged.add('b3');
  r.green = true;
  const close = r.deps.close;
  let fail = true;
  r.deps.close = async (c, t, why) => { if (fail && t.id === 'a') throw new Error('gh failed'); return close(c, t, why); };
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.closed, ['b2']);
  fail = false;
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.closed, ['b2', 'a']);
  assert.deepStrictEqual(r.log.starts, [2, 3]);
});

test('after a merge no more Dev starts, and a refused start is said once and tried again', async () => {
  const r = room();
  r.refuse('2 tasks are already being built.');
  r.clock.advance(31 * MIN);
  await swarm.pass(r.deps);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, []);
  assert.strictEqual(r.log.said.length, 1);
  r.refuse(null);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, [2, 3]);
  const m = room();
  m.merged.add('a');
  m.clock.advance(31 * MIN);
  await swarm.pass(m.deps);
  assert.deepStrictEqual(m.log.starts, []);
});

test('no Dev starts while a pull request of the fix ticket has a merge verdict and waits only on the person, and one starts when it does not', async () => {
  const r = room();
  r.tasks[0].state = 'waiting_on_you';
  r.tasks[0].pr = 'https://github.com/o/r/pull/2477';
  r.waits.add('a');
  r.clock.advance(31 * MIN);
  await swarm.pass(r.deps);
  r.clock.advance(60 * MIN);
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, []);
  assert.strictEqual(r.tasks.length, 1);
  r.waits.delete('a');
  await swarm.pass(r.deps);
  assert.deepStrictEqual(r.log.starts, [2, 3]);
});
