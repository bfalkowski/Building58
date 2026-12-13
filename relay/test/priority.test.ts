// A Dev's commands run at a lower CPU priority (relay/priority.ts); other roles run as they were.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import * as priority from '../priority.ts';

const nice = ['/usr/bin/nice', '/bin/nice'].find((p) => require('fs').existsSync(p));

test('a Dev starts under nice', { skip: !nice }, () => {
  const cmd = priority.lowered('dev', ['claude', '--x']);
  assert.deepStrictEqual(cmd.slice(1), ['-n', String(priority.NICE), 'claude', '--x']);
});

test('other roles and sessions with no role keep their command', () => {
  for (const role of ['lead', 'pm', 'reviewer', 'coo', 'security', null]) assert.deepStrictEqual(priority.lowered(role, ['claude']), ['claude']);
});

test('no nice on the computer leaves the command alone', () => {
  assert.deepStrictEqual(priority.lowered('dev', ['claude'], ['/nowhere/nice']), ['claude']);
});

test('a command started that way, and what it starts, run at the lower priority', { skip: !nice }, () => {
  const base = Number(spawnSync('ps', ['-o', 'ni=', '-p', String(process.pid)], { encoding: 'utf8' }).stdout);
  const cmd = priority.lowered('dev', ['sh', '-c', 'ps -o ni= -p $$']);
  const r = spawnSync(cmd[0], cmd.slice(1), { encoding: 'utf8' });
  assert.strictEqual(Number(r.stdout), Math.min(19, base + priority.NICE));
});
