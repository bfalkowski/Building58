// An old free-text skills list in the settings file (devSkills and the other roles') becomes the role's
// extra skills once: the coded skills drop out of it, the entries a person typed stay, and the old key goes.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';

test('an old skills list with an extra entry is migrated to the extra field once', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-migrate-'));
  const file = path.join(scratch, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({
    devSkills: 'mattpocock-skills:implement, mattpocock-skills:pr, my-plugin:thing',
    reviewerSkills: 'mattpocock-skills:code-review, pstack:blast-radius',
    pmSkills: 'pstack:sharpen; rm -rf /',
    wipLimit: 2
  }));
  const run = () => JSON.parse(execFileSync(process.execPath, ['-e',
    "const c = require('./relay/config.ts'); console.log(JSON.stringify({ dev: c.get('devExtraSkills'), reviewer: c.get('reviewerExtraSkills'), pm: c.get('pmExtraSkills'), lead: c.get('leadExtraSkills') }));"],
  { cwd: path.join(import.meta.dirname, '..', '..'), env: { ...process.env, RELAY_SETTINGS_FILE: file, RELAY_STATE_DIR: scratch }, encoding: 'utf8' }).trim().split('\n').pop());
  try {
    const first = run();
    assert.strictEqual(first.dev, 'my-plugin:thing', 'the entry a person typed is kept, the coded ones are not copied');
    assert.strictEqual(first.reviewer, '', 'a list of only coded skills leaves no extras');
    assert.strictEqual(first.pm, 'mattpocock-skills:writing-for-agents', 'a bad old list is dropped and the default stands');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepStrictEqual(Object.keys(saved).filter((k) => /Skills$/.test(k)).sort(), ['devExtraSkills', 'reviewerExtraSkills'], 'the old keys are gone');
    assert.strictEqual(saved.wipLimit, 2);
    fs.writeFileSync(file, JSON.stringify({ ...saved, devExtraSkills: 'other:one' }));
    assert.strictEqual(run().dev, 'other:one', 'a second start does not migrate again');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
});

test('a file with both the old and the new key keeps the new one and deletes the old one', () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-migrate-both-'));
  const file = path.join(scratch, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ devSkills: 'old:one', devExtraSkills: 'new:one', reviewerSkills: 'old:two' }));
  try {
    const dev = execFileSync(process.execPath, ['-e', "const c = require('./relay/config.ts'); console.log(c.get('devExtraSkills'));"],
      { cwd: path.join(import.meta.dirname, '..', '..'), env: { ...process.env, RELAY_SETTINGS_FILE: file, RELAY_STATE_DIR: scratch }, encoding: 'utf8' }).trim().split('\n').pop();
    assert.strictEqual(dev, 'new:one', 'the new list wins over the old one');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(saved.devExtraSkills, 'new:one');
    assert.strictEqual(saved.reviewerExtraSkills, 'old:two', 'a role with only the old key is still migrated');
    assert.deepStrictEqual(Object.keys(saved).filter((k) => /^[a-z]+Skills$/.test(k)), [], 'no old key is left');
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
});
