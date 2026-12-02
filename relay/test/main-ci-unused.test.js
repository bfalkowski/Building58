'use strict';
// Main's CI polls only branches that an open task uses or that Autopilot asked about lately (T-397 follow-up).
process.env.RELAY_MAIN_CI_POLL_SECONDS = '1';
const test = require('node:test');
const assert = require('node:assert');
const door = require('../gh.js');
const tasks = require('../tasks.js');
const mainCi = require('../main-ci.js');

test('a branch no task or ticket uses any more stops being asked about', async () => {
  const asked = [];
  door.exec = async (args) => { asked.push(args[3]); return { stdout: '[]' }; };
  const all = [{ repo: '/nowhere/a', base: 'old', state: 'done' }, { repo: '/nowhere/a', base: 'open', state: 'building' }];
  tasks.channels = () => ['c'];
  tasks.list = () => all;
  await mainCi.check('c', '/nowhere/a', 'ready-ticket');
  await mainCi.poll();
  assert.deepStrictEqual([...new Set(asked)].sort(), ['open', 'ready-ticket']);
  const now = Date.now();
  Date.now = () => now + 3200;
  asked.length = 0;
  await mainCi.poll();
  assert.deepStrictEqual([...new Set(asked)], ['open'], 'the done task and the unasked ticket are dropped');
});
