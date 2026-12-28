// The fake gh's gatePrView (relay/test/fake-gh.ts): a `gh pr view` that waits at the gate writes <gate>.held as it starts to wait,
// so a test waits for a look that is held and does not count calls (a call counted just after the gate was written can be one that read no gate; ticket 2069).
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { writeAnswers, removeDir, until, bun } from './helpers.ts';

const view = (dir) => new Promise<number | null>((resolve) => spawn(bun(), [path.join(import.meta.dirname, 'fake-gh.ts'), 'pr', 'view', 'x'], { env: { ...process.env, FAKE_GH_DIR: dir }, stdio: 'ignore' }).on('exit', resolve));

test('a pr view at a gate says it is held, and one with no gate does not', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  t.after(() => removeDir(dir));
  const gate = path.join(dir, 'open');
  writeAnswers(dir, JSON.stringify({}));
  await view(dir);
  assert.ok(!fs.existsSync(gate + '.held'), 'no gate, no held file');
  writeAnswers(dir, JSON.stringify({ gatePrView: gate }));
  const done = view(dir);
  await until(() => fs.existsSync(gate + '.held'), 'the look to be held');
  fs.writeFileSync(gate, '');
  assert.notStrictEqual(await done, null);
});
