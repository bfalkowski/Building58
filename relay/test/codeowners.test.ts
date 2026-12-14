// .github/CODEOWNERS names the person as owner of every path relay/setup-files.ts calls the room's setup, and of
// the files only a person merges (PROTECTED in relay/autopilot-plan.ts), so the ruleset on main holds the same rule.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as setupFiles from '../setup-files.ts';
import { PROTECTED } from '../autopilot-plan.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const owned = fs.readFileSync(path.join(ROOT, '.github', 'CODEOWNERS'), 'utf8').split('\n').filter((l) => l.trim() && !l.startsWith('#')).map((l) => l.trim().split(/\s+/));

function ownerOf(file) {
  let who = null;
  for (const [pattern, ...owners] of owned) {
    const p = pattern.replace(/^\//, '');
    if (p.endsWith('/') ? file.startsWith(p) : file === p) who = owners;
  }
  return who && who.length ? who : null;
}

test('CODEOWNERS gives the person every file of the room\'s setup and every file only a person merges, and nothing else', () => {
  const setup = ['package.json', 'bun.lock', 'bunfig.toml', 'docker/start.sh', 'Dockerfile', 'compose.yaml', 'setup.sh', '.claude/settings.json', 'plugins.json', 'relay/setup-files.ts', '.github/CODEOWNERS'];
  for (const f of setup.concat(PROTECTED)) assert.deepStrictEqual(ownerOf(f), ['@bfalkowski'], f);
  for (const f of setup) assert.ok(setupFiles.touches([f]).length, 'setup-files.ts holds ' + f + ' too');
  for (const f of ['relay/worker.ts', 'office/app.js', 'relay/test/x.test.ts', 'docs/spec.md', '.claude/skills/verify/SKILL.md', '.githooks/pre-push']) {
    assert.strictEqual(ownerOf(f), null, f + ' merges by itself');
    assert.deepStrictEqual(setupFiles.touches([f]), [], f);
  }
});
