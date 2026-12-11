// writeAnswers (helpers.js) replaces the fake gh's answers.json by rename, so a fake gh call never reads a truncated file.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { writeAnswers, removeDir } = require('./helpers.js');

test('writeAnswers swaps in a new file and leaves nothing else in the folder', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'write-answers-'));
  t.after(() => removeDir(dir));
  const file = path.join(dir, 'answers.json');
  writeAnswers(dir, '{"a":1}');
  const first = fs.statSync(file).ino;
  writeAnswers(dir, '{"a":2}');
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{"a":2}');
  assert.notStrictEqual(fs.statSync(file).ino, first, 'the file was rewritten in place, so a reader can see it empty');
  assert.deepStrictEqual(fs.readdirSync(dir), ['answers.json']);
});
