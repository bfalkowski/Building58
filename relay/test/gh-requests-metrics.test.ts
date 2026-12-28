// Requests to GitHub by hour and kind (T-1951 part 3): relay/gh.ts sorts each call (list, comments, read, write, merge), the metrics
// store counts it in its hour and saves it, a restart reads it back, and Metrics answers the counts. A fake run of calls, no sleep.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { removeDir } from './helpers.ts';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-metrics-'));
process.env.RELAY_STATE_DIR = scratch;
process.env.RELAY_GH_BUDGET = 'off';
const gh = await import('../gh.ts'), plan = await import('../metrics-plan.ts'), metrics = await import('../metrics.ts');
test.after(() => removeDir(scratch));

test('each call is sorted by what it does, and a read is not taken for a write', () => {
  const sort = gh.sortOf;
  assert.strictEqual(sort(['pr', 'merge', '7', '--squash']), 'merge');
  assert.strictEqual(sort(['api', '-X', 'PUT', 'repos/o/r/pulls/7/merge']), 'merge');
  assert.strictEqual(sort(['pr', 'comment', '7', '--body', 'x']), 'write');
  assert.strictEqual(sort(['api', 'repos/o/r/issues/7/comments', '-f', 'body=x']), 'write');
  assert.strictEqual(sort(['api', 'graphql', '-f', 'query=mutation { x }']), 'write');
  assert.strictEqual(sort(['api', 'graphql', '-f', 'query=query { x }']), 'read');
  assert.strictEqual(sort(['api', 'repos/o/r/issues/7/comments']), 'comments');
  assert.strictEqual(sort(['pr', 'view', '7', '--comments']), 'comments');
  assert.strictEqual(sort(['pr', 'list']), 'list');
  assert.strictEqual(sort(['api', '-i', 'repos/o/r/pulls?state=open']), 'list');
  assert.strictEqual(sort(['api', 'repos/o/r/pulls/7/files']), 'list');
  assert.strictEqual(sort(['api', 'repos/o/r/pulls/7']), 'read');
  assert.strictEqual(sort(['pr', 'view', '7']), 'read');
});

const HOUR = 3600000;
const AT = Date.parse('2026-11-24T12:30:00.000Z');
const rows = (view) => view.hours.map((h) => [h.hour, h.list, h.comments, h.read, h.write, h.merge]);

test('the plan counts each kind in its own hour, leaves hours out of the range, and a saved store reads back the same', () => {
  const hourOf = (at) => new Date(Math.floor(at / HOUR) * HOUR).toISOString();
  const store = plan.blank();
  for (let i = 0; i < 3; i++) plan.noteGithub(store, 'list', AT - HOUR);
  plan.noteGithub(store, 'merge', AT - HOUR);
  plan.noteGithub(store, 'read', AT);
  plan.noteGithub(store, 'read', AT);
  plan.noteGithub(store, 'write', AT);
  plan.noteGithub(store, 'comments', AT);
  assert.strictEqual(plan.noteGithub(store, 'bogus', AT), false);
  assert.strictEqual(plan.noteGithub(store, 'read', NaN), false);
  const back = plan.shape(JSON.parse(JSON.stringify(store)));
  const view = plan.githubOf(back.github, AT - 24 * HOUR);
  assert.deepStrictEqual(rows(view), [[hourOf(AT - HOUR), 3, 0, 0, 0, 1], [hourOf(AT), 0, 1, 2, 1, 0]]);
  assert.strictEqual(view.total, 8);
  assert.strictEqual(plan.githubOf(back.github, AT + HOUR).total, 0, 'hours before the range are left out');
  assert.ok(plan.csv(plan.build({ ...metrics.inputOf('c', '1d', AT), github: back.github, now: AT, range: '1d' })).includes('github_requests'));
});

test('a fake run of calls through the relay is counted by kind, and a restart on the same folder reads the same counts', () => {
  const run = (mode) => spawnSync(process.execPath, [path.join(import.meta.dirname, 'gh-requests-metrics.fixture.ts'), mode], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, RELAY_STATE_DIR: scratch, RELAY_GH_BUDGET: 'off' } });
  const first = run('count');
  assert.strictEqual(first.status, 0, first.stderr);
  const second = run('read');
  assert.strictEqual(second.status, 0, second.stderr);
  const github = JSON.parse(second.stdout.trim().split('\n').pop());
  const sum = (k) => github.reduce((n, x) => n + x[k], 0);
  assert.deepStrictEqual(['list', 'comments', 'read', 'write', 'merge'].map(sum), [3, 1, 2, 1, 1], first.stdout + first.stderr + second.stderr + second.stdout);
  assert.ok(github.every((x) => x.at % HOUR === 0), 'each row is one whole hour');
});
