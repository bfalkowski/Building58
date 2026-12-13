// The relay's code (relay/relay-code.ts): which files count, the switch, the own-repo test, and how Autopilot's plan
// (relay/autopilot-plan.ts) and the Lead's Ready to merge note (relay/ready-plan.ts) use it.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as relayCode from '../relay-code.ts';
import { forPr, lockedOf } from '../autopilot-plan.ts';
import { whoMerges } from '../ready-plan.ts';

const H = 'a'.repeat(40);
const GREEN = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const PR = { state: 'OPEN', headRefOid: H, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', statusCheckRollup: GREEN };

test('the relay\'s code: the relay, the page, the container, the hooks, the settings and the packages, not the tests or the docs', () => {
  const code = ['relay/worker.ts', 'relay/test-slots.ts', 'office/app.js', 'shared/relay.js', 'index.html', 'docker/start.sh', 'Dockerfile', 'compose.yaml',
    'setup.sh', '.githooks/pre-commit', '.claude/settings.json', 'plugins.json', 'package.json', 'bun.lock', 'bunfig.toml'];
  const other = ['relay/test/x.test.ts', 'docs/spec.md', 'README.md', 'a/relay/worker.ts', 'office', 'docs/index.html', 'tsconfig.json'];
  assert.deepStrictEqual(relayCode.touches(code.concat(other)), code);
  assert.deepStrictEqual(relayCode.touches(['relay/a.ts', 'relay/a.ts']), ['relay/a.ts'], 'once each');
  assert.strictEqual(relayCode.listed(['a', 'b', 'c']), 'a, b, c');
  assert.strictEqual(relayCode.listed(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more');
});

test('the gate is on unless RELAY_CODE_GATE is off', () => {
  assert.strictEqual(relayCode.gated({}), true);
  assert.strictEqual(relayCode.gated({ RELAY_CODE_GATE: 'on' }), true);
  assert.strictEqual(relayCode.gated({ RELAY_CODE_GATE: 'OFF' }), false);
});

test('the relay\'s own repo is its folder, a link to it, a clone of the same GitHub repo, or a PR on it', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'relay-code-')));
  const repo = (name, url) => { const d = path.join(dir, name); fs.mkdirSync(d); execFileSync('git', ['init', '-q'], { cwd: d }); if (url) execFileSync('git', ['remote', 'add', 'origin', url], { cwd: d }); return d; };
  const relayDir = repo('relay', 'https://github.com/Acme/Building58.git'), clone = repo('clone', 'git@github.com:acme/building58.git'), project = repo('project', 'https://github.com/acme/widgets.git');
  fs.symlinkSync(relayDir, path.join(dir, 'link'));
  assert.strictEqual(relayCode.ownRepo(relayDir, relayDir), true);
  assert.strictEqual(relayCode.ownRepo(path.join(dir, 'link'), relayDir), true);
  assert.strictEqual(relayCode.ownRepo(clone, relayDir), true, 'a clone of the same GitHub repo');
  assert.strictEqual(relayCode.ownRepo(project, relayDir), false);
  assert.strictEqual(relayCode.ownRepo(null, relayDir), false);
  const was = process.env.RELAY_UPDATE_DIR;
  process.env.RELAY_UPDATE_DIR = relayDir;
  try {
    assert.strictEqual(relayCode.ownPr('https://github.com/acme/building58/pull/7'), true);
    assert.strictEqual(relayCode.ownPr('https://github.com/acme/widgets/pull/7'), false);
    assert.strictEqual(relayCode.ownPr('nonsense'), false);
  } finally { if (was === undefined) delete process.env.RELAY_UPDATE_DIR; else process.env.RELAY_UPDATE_DIR = was; }
});

test('Autopilot\'s plan hands a relay code PR in the relay\'s own repo to the person, and not one in another repo', () => {
  const merge = { kind: 'merge', commit: H, posted: 'https://x' };
  const own = forPr(PR, ['relay/worker.ts', 'docs/a.md'], merge, 1, 3, false, undefined, false, 'main', true);
  assert.deepStrictEqual([own.act, own.reason], ['person', 'protected-file']);
  assert.strictEqual(own.why, 'It changes relay/worker.ts, which only a person merges, since the relay\'s own code runs with every secret the room holds.');
  assert.notStrictEqual(forPr(PR, ['relay/worker.ts'], merge, 1, 3, false, undefined, false, 'main', false).act, 'person', 'another repo\'s relay/ is its own business');
  assert.notStrictEqual(forPr(PR, ['docs/a.md'], merge, 1, 3, false, undefined, false, 'main', true).act, 'person', 'docs alone merge');
  const many = forPr(PR, ['relay/a.ts', 'relay/b.ts', 'office/c.js', 'office/d.js'], merge, 1, 3, false, undefined, false, 'main', true);
  assert.strictEqual(many.why, 'It changes relay/a.ts, relay/b.ts, office/c.js and 1 more files, which only a person merges, since the relay\'s own code runs with every secret the room holds.');
  assert.deepStrictEqual(lockedOf(['CLAUDE.md', 'relay/a.ts']), ['CLAUDE.md'], 'without own, only the rule files');
  const was = process.env.RELAY_CODE_GATE;
  process.env.RELAY_CODE_GATE = 'off';
  try { assert.deepStrictEqual(lockedOf(['CLAUDE.md', 'relay/a.ts'], true), ['CLAUDE.md'], 'off leaves the rule files locked'); } finally { if (was === undefined) delete process.env.RELAY_CODE_GATE; else process.env.RELAY_CODE_GATE = was; }
});

test('the Ready to merge note names the person for relay code in the relay\'s own repo', () => {
  assert.strictEqual(whoMerges(['relay/worker.ts'], { leadMerges: true, own: true }), 'the person, since it changes relay/worker.ts, which only a person merges.');
  assert.strictEqual(whoMerges(['relay/worker.ts'], { leadMerges: true, own: false }), 'the Lead, under the merge rung, unless the person merges it first.');
});
