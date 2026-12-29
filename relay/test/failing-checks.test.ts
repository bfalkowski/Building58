// A failing check's message holds its name, link and log tail; the same failure read twice is told once; a changed
// set is told again; a cancelled check is never told; an unreadable log still names its check (relay/failing-checks.ts).
import test from 'node:test';
import assert from 'node:assert';
import * as failing from '../failing-checks.ts';
import { failedOf } from '../pipeline.ts';

const URL1 = 'https://github.com/acme/w/actions/runs/55/job/77';
const lines = (n) => Array.from({ length: n }, (_, i) => 'line ' + (i + 1)).join('\n');

test('a failing check is told with its name, link and the last 20 log lines, keys taken out', async () => {
  const asked = [];
  const run = async (args) => { asked.push(args); return lines(30) + '\napi_key=abcdefghijkl'; };
  const text = await failing.textOf([{ name: 'unit', url: URL1 }], '/repo', run);
  assert.match(text, /unit \(https:\/\/github.com\/acme\/w\/actions\/runs\/55\/job\/77\)/);
  assert.match(text, /line 30/);
  assert.doesNotMatch(text, /line 10\b/);
  assert.doesNotMatch(text, /abcdefghijkl/);
  assert.deepEqual(asked[0], ['run', 'view', '55', '--log-failed', '--job', '77']);
});

test('an unreadable log still names the check', async () => {
  const text = await failing.textOf([{ name: 'unit', url: URL1 }, { name: 'lint', url: 'https://example.com/x' }], '/repo', async () => { throw new Error('no'); });
  assert.match(text, /- unit \(.*\): its log could not be read/);
  assert.match(text, /- lint \(.*\): its log could not be read/);
});

test('a cancelled check is not in the failing list, a failed one is', () => {
  const rollup = [{ name: 'a', conclusion: 'CANCELLED', detailsUrl: URL1 }, { name: 'b', conclusion: 'FAILURE', detailsUrl: URL1 }];
  assert.deepEqual(failedOf(rollup).map((c) => c.name), ['b']);
  assert.equal(failedOf([rollup[0]]).length, 0);
});

test('the same failure read twice is one message, a changed set is one more', () => {
  const rec: any = {}, a = [{ name: 'a' }], ab = [{ name: 'b' }, { name: 'a' }];
  assert.equal(failing.unseen(rec, 'k', 'h1', a), true);
  assert.equal(failing.unseen(rec, 'k', 'h1', a), false);
  assert.equal(failing.unseen(rec, 'k', 'h1', ab), true);
  assert.equal(failing.unseen(rec, 'k', 'h1', [{ name: 'a' }, { name: 'b' }]), false);
  assert.equal(failing.unseen(rec, 'k', 'h2', ab), true);
});
