// A relay `git status` takes the checkout's index.lock to refresh the index, so a Dev's commit made at that
// moment fails with "another git process seems to be running" (relay/test/autopilot-stall-back.test.ts, runs
// 51963093572 and 52031187313). Every status the relay runs says --no-optional-locks.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = path.join(import.meta.dirname, '..');
const bare = (line) => /'status', '--porcelain'/.test(line) && !/--no-optional-locks/.test(line);

test('every git status in the relay is lock-free, and the check refuses one that is not', () => {
  assert.ok(bare("await git(folder, ['status', '--porcelain'])"), 'the check sees a plain status');
  assert.ok(!bare("await git(folder, ['--no-optional-locks', 'status', '--porcelain'])"), 'and lets a lock-free one by');
  const bad = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((l, i) => { if (bare(l)) bad.push(f + ':' + (i + 1)); });
  }
  assert.deepStrictEqual(bad, []);
});
