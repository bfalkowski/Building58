// Requests to GitHub by hour and kind (T-1951 part 3): relay/gh.ts sorts each call (list, comments, read, write, merge), the metrics
// store counts it in its hour and saves it, a restart reads it back, and Metrics answers the counts. A fake run of calls, no sleep.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test, { mock } from 'node:test';
import assert from 'node:assert';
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

test('a fake run of calls shows the right count for each kind and hour, and it survives a restart', () => {
  const HOUR = 3600000;
  const NOW = Math.floor((Date.now() - 5 * HOUR) / HOUR) * HOUR + HOUR / 2, hourOf = (at) => new Date(Math.floor(at / HOUR) * HOUR).toISOString();
  const seen = [], said = [], was = console.error;
  console.error = (...a) => { said.push(a.join(' ')); };
  gh.tap((sort, at) => seen.push([sort, at, plan.noteGithub(plan.blank(), sort, at)]));
  mock.timers.enable({ apis: ['Date'], now: NOW - HOUR });
  for (let i = 0; i < 3; i++) gh.count(['pr', 'list']);
  gh.count(['pr', 'merge', '7']);
  mock.timers.setTime(NOW);
  gh.count(['pr', 'view', '7']);
  gh.count(['pr', 'view', '8']);
  gh.count(['pr', 'comment', '8', '--body', 'x']);
  gh.count(['api', 'repos/o/r/issues/8/comments']);
  mock.timers.reset();
  const before = metrics.githubState();
  metrics.saveGithub();
  console.error = was;
  assert.ok(fs.existsSync(metrics.FILE), 'the metrics file is saved: ' + JSON.stringify({ made: gh.made(), tapped: gh.tapped(), before, after: metrics.githubState(), said, seen, now: NOW, folder: fs.readdirSync(path.dirname(metrics.FILE)), file: metrics.FILE }));
  const saved = plan.shape(JSON.parse(fs.readFileSync(metrics.FILE, 'utf8')));
  const mine = saved.github.filter((x) => x.at <= NOW);
  const view = plan.githubOf(mine, NOW - 24 * HOUR);
  assert.deepStrictEqual(view.hours.map((h) => [h.hour, h.list, h.comments, h.read, h.write, h.merge]), [
    [hourOf(NOW - HOUR), 3, 0, 0, 0, 1],
    [hourOf(NOW), 0, 1, 2, 1, 0],
  ]);
  assert.strictEqual(view.total, 8);
  assert.strictEqual(plan.githubOf(mine, NOW + HOUR).total, 0, 'hours before the range are left out');
  assert.strictEqual(metrics.inputOf('c', '1d', NOW).github.filter((x) => x.at <= NOW).length, 2);
  assert.ok(plan.csv(plan.build({ ...metrics.inputOf('c', '1d', NOW), now: NOW, range: '1d' })).includes('github_requests'));
});
