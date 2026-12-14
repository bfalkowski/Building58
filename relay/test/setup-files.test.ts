// The room's setup (relay/setup-files.ts): which files count, the switch, the own-repo test, and how Autopilot's plan
// (relay/autopilot-plan.ts) and the Lead's Ready to merge note (relay/ready-plan.ts) use it.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as setupFiles from '../setup-files.ts';
import { forPr, lockedOf } from '../autopilot-plan.ts';
import { whoMerges } from '../ready-plan.ts';

const H = 'a'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const PR = { state: 'OPEN', headRefOid: H, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };

test('the room\'s setup: the packages, the container, Claude Code\'s settings, the plugins, the room\'s gates and the lock\'s own list, not the rest of the code', () => {
  const setup = ['package.json', 'bun.lock', 'bunfig.toml', 'docker/start.sh', 'Dockerfile', 'compose.yaml', 'setup.sh', '.claude/settings.json',
    '.claude/settings.local.json', 'plugins.json', 'relay/egress-hosts.json', 'relay/cf-access.ts', '.githooks/check-secrets.js', '.githooks/pre-push',
    'relay/setup-files.ts', '.github/CODEOWNERS'];
  const other = ['relay/worker.ts', 'relay/autopilot-plan.ts', 'office/app.js', 'shared/relay.js', 'index.html', 'relay/access.ts', 'relay/egress-proxy.ts', '.claude/skills/verify/SKILL.md',
    'relay/test/x.test.ts', 'docs/spec.md', 'README.md', 'a/package.json', 'docker', 'tsconfig.json', '.github/workflows/ci.yml'];
  assert.deepStrictEqual(setupFiles.touches(setup.concat(other)), setup);
  assert.deepStrictEqual(setupFiles.touches(['bun.lock', 'bun.lock']), ['bun.lock'], 'once each');
  assert.strictEqual(setupFiles.listed(['a', 'b', 'c']), 'a, b, c');
  assert.strictEqual(setupFiles.listed(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
});

test('the gate is on unless SETUP_GATE is off', () => {
  assert.strictEqual(setupFiles.gated({}), true);
  assert.strictEqual(setupFiles.gated({ SETUP_GATE: 'on' }), true);
  assert.strictEqual(setupFiles.gated({ SETUP_GATE: 'OFF' }), false);
});

test('the relay\'s own repo is its folder, a link to it, a clone of the same GitHub repo, or a PR on it', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-code-')));
  const repo = (name, url) => { const d = path.join(dir, name); fs.mkdirSync(d); execFileSync('git', ['init', '-q'], { cwd: d }); if (url) execFileSync('git', ['remote', 'add', 'origin', url], { cwd: d }); return d; };
  const relayDir = repo('relay', 'https://github.com/Acme/Building58.git'), clone = repo('clone', 'git@github.com:acme/building58.git'), project = repo('project', 'https://github.com/acme/widgets.git');
  fs.symlinkSync(relayDir, path.join(dir, 'link'));
  assert.strictEqual(setupFiles.ownRepo(relayDir, relayDir), true);
  assert.strictEqual(setupFiles.ownRepo(path.join(dir, 'link'), relayDir), true);
  assert.strictEqual(setupFiles.ownRepo(clone, relayDir), true, 'a clone of the same GitHub repo');
  assert.strictEqual(setupFiles.ownRepo(project, relayDir), false);
  assert.strictEqual(setupFiles.ownRepo(null, relayDir), false);
  const was = process.env.RELAY_UPDATE_DIR;
  process.env.RELAY_UPDATE_DIR = relayDir;
  try {
    assert.strictEqual(setupFiles.ownPr('https://github.com/acme/building58/pull/7'), true);
    assert.strictEqual(setupFiles.ownPr('https://github.com/acme/widgets/pull/7'), false);
    assert.strictEqual(setupFiles.ownPr('nonsense'), false);
  } finally { if (was === undefined) delete process.env.RELAY_UPDATE_DIR; else process.env.RELAY_UPDATE_DIR = was; }
});

test('Autopilot\'s plan hands a setup PR in the relay\'s own repo to the person, and not one in another repo', () => {
  const merge = { kind: 'merge', commit: H, posted: 'https://x' };
  const own = forPr(PR, ['package.json', 'docs/a.md'], merge, 1, 3, false, undefined, false, 'main', true);
  assert.deepStrictEqual([own.act, own.reason], ['person', 'protected-file']);
  assert.strictEqual(own.why, 'It changes package.json, which only a person merges, since it changes what the room installs or trusts.');
  assert.notStrictEqual(forPr(PR, ['relay/worker.ts'], merge, 1, 3, false, undefined, false, 'main', true).act, 'person', 'the rest of the relay\'s code merges by itself');
  assert.notStrictEqual(forPr(PR, ['package.json'], merge, 1, 3, false, undefined, false, 'main', false).act, 'person', 'another repo\'s relay/ is its own business');
  assert.notStrictEqual(forPr(PR, ['docs/a.md'], merge, 1, 3, false, undefined, false, 'main', true).act, 'person', 'docs alone merge');
  const many = forPr(PR, ['package.json', 'bun.lock', 'docker/a.sh', 'docker/b.sh', 'relay/worker.ts'], merge, 1, 3, false, undefined, false, 'main', true);
  assert.strictEqual(many.why, 'It changes package.json, bun.lock, docker/a.sh and 1 more files, which only a person merges, since it changes what the room installs or trusts.');
  assert.deepStrictEqual(lockedOf(['CLAUDE.md', 'relay/a.ts']), ['CLAUDE.md'], 'without own, only the rule files');
  const was = process.env.SETUP_GATE;
  process.env.SETUP_GATE = 'off';
  try { assert.deepStrictEqual(lockedOf(['CLAUDE.md', 'relay/a.ts'], true), ['CLAUDE.md'], 'off leaves the rule files locked'); } finally { if (was === undefined) delete process.env.SETUP_GATE; else process.env.SETUP_GATE = was; }
});

test('the Ready to merge note names the person for a setup change in the relay\'s own repo', () => {
  assert.strictEqual(whoMerges(['package.json'], { leadMerges: true, own: true }), 'the person, since it changes package.json, which only a person merges.');
  assert.strictEqual(whoMerges(['package.json'], { leadMerges: true, own: false }), 'the Lead, under the merge rung, unless the person merges it first.');
});
