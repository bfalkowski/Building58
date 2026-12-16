// The release rule (relay/release-version.ts): a tag's version must be package.json's, the workflow
// runs this same function as its first step, and the step runs before any image is built.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { checkReleaseVersion } from '../release-version.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const pkg = (version) => JSON.stringify({ name: 'x', version });

test('a tag that matches package.json passes', () => {
  assert.deepStrictEqual(checkReleaseVersion('v0.8.1', pkg('0.8.1')), { ok: true });
});

test('a tag ahead of package.json fails and says to set it and tag again', () => {
  const r = checkReleaseVersion('v0.8.0', pkg('0.6.0'));
  assert.strictEqual(r.ok, false);
  assert.match(r.message, /0\.8\.0/);
  assert.match(r.message, /0\.6\.0/);
  assert.match(r.message, /pull request/);
  assert.match(r.message, /tag again/);
});

test('a prefix of the version is not a match', () => {
  assert.strictEqual(checkReleaseVersion('v0.8.1', pkg('0.8.10')).ok, false);
  assert.strictEqual(checkReleaseVersion('v0.8.10', pkg('0.8.1')).ok, false);
});

test('a missing version fails', () => {
  assert.strictEqual(checkReleaseVersion('v0.8.1', JSON.stringify({ name: 'x' })).ok, false);
});

test('a tag that is not v and three numbers fails, with shell text kept as data', () => {
  for (const tag of ['0.8.1', 'v0.8', 'v0.8.1-rc1', 'v0.8.1; echo hi', '$(id)', '', undefined]) {
    assert.strictEqual(checkReleaseVersion(tag, pkg('0.8.1')).ok, false, String(tag));
  }
});

test('package.json that is not JSON fails', () => {
  assert.strictEqual(checkReleaseVersion('v0.8.1', '{').ok, false);
});

test('the command exits 1 for a tag that is not package.json\'s and 0 for one that is', () => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const run = (tag) => spawnSync(process.execPath, [path.join(ROOT, 'relay', 'release-version.ts'), tag], { cwd: ROOT, encoding: 'utf8' });
  assert.strictEqual(run('v' + version).status, 0);
  const bad = run('v999.0.0');
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /tag again/);
});

test('release.yml runs the check before it builds or publishes anything, on a tag only', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const at = yml.indexOf('relay/release-version.ts');
  assert.ok(at > 0);
  assert.ok(at < yml.indexOf('docker/setup-buildx-action'));
  assert.ok(at < yml.indexOf('docker/build-push-action'));
  const step = yml.slice(yml.lastIndexOf('- name:', at), at + 80);
  assert.match(step, /github\.ref_type == 'tag'/);
  assert.match(step, /env:\s+TAG: \$\{\{ github\.ref_name \}\}/);
  assert.match(step, /"\$TAG"/);
});
