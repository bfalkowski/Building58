// .github/CODEOWNERS names the person as owner of every path relay/relay-code.ts calls the relay's code, and of
// the files only a person merges (PROTECTED in relay/autopilot-plan.ts), so the ruleset on main holds the same rule.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as relayCode from '../relay-code.ts';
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

test('CODEOWNERS gives the person every file of the relay\'s code and every file only a person merges, and no test', () => {
  const samples = ['relay/worker.ts', 'office/app.js', 'shared/relay.js', 'index.html', 'docker/start.sh', 'Dockerfile', 'compose.yaml', 'setup.sh',
    '.githooks/pre-commit', '.claude/settings.json', 'plugins.json', 'package.json', 'bun.lock', 'bunfig.toml', '.github/CODEOWNERS', '.github/workflows/ci.yml'];
  for (const f of samples.concat(PROTECTED)) assert.deepStrictEqual(ownerOf(f), ['@bfalkowski'], f);
  for (const f of samples) if (!f.startsWith('.github/')) assert.ok(relayCode.touches([f]).length, 'relay-code.ts calls ' + f + ' the relay\'s code too');
  assert.strictEqual(ownerOf('relay/test/x.test.ts'), null, 'a test has no owner');
  assert.strictEqual(ownerOf('docs/spec.md'), null);
});
