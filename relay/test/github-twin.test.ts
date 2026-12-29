// The GitHub twin (relay/test/github-twin.ts, ticket 1359 part 3): a hidden scenario runs against it, and the PR state it
// seeded is read back after the room posted its score. A call the twin does not copy fails with a clear error, never a silent pass.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import { removeDir, bun } from './helpers.ts';
import { seed, prOf } from './github-twin-state.ts';
import { commentOf, scenarioOf, judge } from '../acceptance-plan.ts';

const PR = 'https://github.com/acme/widgets/pull/12';
const twin = (dir, args, input = '') => spawnSync(bun(), [path.join(import.meta.dirname, 'github-twin.ts'), ...args], { env: { ...process.env, GITHUB_TWIN_DIR: dir }, input, encoding: 'utf8' });
const fresh = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-twin-')); t.after(() => removeDir(dir)); return dir; };

test('a scenario posts its score on a seeded PR and reads the PR state back', (t) => {
  const dir = fresh(t);
  seed(dir, [{ repo: 'acme/widgets', number: 12, title: 'Zebra', headRefName: 'task/zebra', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] }]);
  const view = JSON.parse(twin(dir, ['pr', 'view', PR, '--json', 'title,state,statusCheckRollup,labels']).stdout);
  assert.deepStrictEqual(view, { title: 'Zebra', state: 'OPEN', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }], labels: [] });
  const s = scenarioOf({ id: 'zebra', title: 'Zebra', goal: 'Drag.', bar: 0.8, gates: [{ id: 'page', text: 'Loads' }] });
  const posted = twin(dir, ['pr', 'comment', PR, '--body-file', '-'], commentOf(judge(s, { gates: [{ id: 'page', passed: true }], score: 0.9 }, 12, 'now')));
  assert.strictEqual(posted.status, 0, posted.stderr);
  assert.match(posted.stdout, /pull\/12#issuecomment-9001/);
  assert.strictEqual(twin(dir, ['pr', 'edit', PR, '--add-label', 'accepted']).status, 0);
  const back = prOf(dir, PR);
  assert.strictEqual(back.comments.length, 1);
  assert.match(back.comments[0].body, /Hidden acceptance check: success/);
  assert.deepStrictEqual(back.labels, ['accepted']);
  const viaApi = JSON.parse(twin(dir, ['api', 'repos/acme/widgets/issues/12/comments']).stdout);
  assert.strictEqual(viaApi[0].body, back.comments[0].body);
  assert.deepStrictEqual(JSON.parse(twin(dir, ['pr', 'list', '--head', 'task/zebra', '--json', 'number']).stdout), [{ number: 12 }]);
  assert.deepStrictEqual(JSON.parse(twin(dir, ['pr', 'list', '--head', 'task/other', '--json', 'number']).stdout), []);
  const missing = twin(dir, ['pr', 'view', 'https://github.com/acme/widgets/pull/99', '--json', 'title']);
  assert.strictEqual(missing.status, 1, 'a PR that was not seeded is not found');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').split('\n').filter(Boolean).length, 7, 'each call is logged');
});

test('a call the twin does not copy fails with a clear error and changes nothing', (t) => {
  const dir = fresh(t);
  seed(dir, [{ repo: 'acme/widgets', number: 12 }]);
  const before = fs.readFileSync(path.join(dir, 'state.json'), 'utf8');
  for (const call of [['pr', 'merge', PR, '--merge'], ['pr', 'create', '--title', 'x'], ['run', 'list'], ['api', 'graphql'], ['api', 'repos/acme/widgets/issues/12/comments', '-X', 'POST', '-f', 'body=x'], ['pr', 'view', PR, '--json', 'reviewDecision'], ['pr', 'view', PR], ['pr', 'comment', PR, '--body', 'x']]) {
    const r = twin(dir, call);
    assert.strictEqual(r.status, 2, call.join(' ') + ': ' + r.stderr);
    assert.match(r.stderr, /^github twin: not copied: /, call.join(' '));
    assert.strictEqual(r.stdout, '', 'a call not copied prints no answer');
  }
  assert.strictEqual(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'), before, 'state is unchanged');
});
