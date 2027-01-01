// Which PRs the nightly Exhibit run checks (relay/exhibit-nightly-plan.ts).
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { plan } from '../exhibit-nightly-plan';

const NOW = Date.parse('2026-11-26T03:00:00Z');
const sha = (c) => c.repeat(40);
const pr = (number, over?) => ({ number, headRefOid: sha('a'), state: 'MERGED', isCrossRepository: false, updatedAt: '2026-11-26T01:00:00Z', ...over });
const run = (prs, extra?) => plan({ prs, stored: [], now: NOW, hours: 48, max: 30, minPr: 1, ...extra }).picked;

test('a merged or open PR of this repo is picked, the newest first', () => {
  const got = run([pr(1, { updatedAt: '2026-11-25T10:00:00Z' }), pr(2, { state: 'OPEN', headRefOid: sha('b') }), pr(3, { updatedAt: '2026-11-26T02:00:00Z', headRefOid: sha('c') })]);
  assert.deepStrictEqual(got, [{ pr: 3, head: sha('c') }, { pr: 2, head: sha('b') }, { pr: 1, head: sha('a') }]);
});

test('a PR from a fork, a closed one and an open one not updated within the hours are left out', () => {
  const got = run([pr(1, { isCrossRepository: true }), pr(2, { state: 'CLOSED' }), pr(3, { state: 'OPEN', updatedAt: '2026-11-23T02:59:00Z' }), pr(4)]);
  assert.deepStrictEqual(got.map((p) => p.pr), [4]);
});

test('a merged PR is checked at any age, so a night that failed is made up later', () => {
  const got = run([pr(1, { updatedAt: '2026-10-01T00:00:00Z' }), pr(2, { state: 'OPEN', updatedAt: '2026-10-01T00:00:00Z' })]);
  assert.deepStrictEqual(got.map((p) => p.pr), [1]);
});

test('a merged PR below minPr is left out', () => {
  assert.deepStrictEqual(run([pr(401), pr(402)], { minPr: 402 }).map((p) => p.pr), [402]);
});

test('waiting counts the PRs that did not fit under max, and a stored head is not counted', () => {
  const stored = ['prs/3/' + sha('a') + '.json'];
  const got = plan({ prs: [pr(1), pr(2), pr(3), pr(4)], stored, now: NOW, hours: 48, max: 2, minPr: 1 });
  assert.strictEqual(got.picked.length, 2);
  assert.strictEqual(got.waiting, 1);
});

test('a PR whose head has a stored exhibit is left out, and one with a new head is checked again', () => {
  const stored = ['prs/1/' + sha('a') + '.json', 'prs/2/' + sha('a') + '.json'];
  const got = run([pr(1), pr(2, { headRefOid: sha('b') })], { stored });
  assert.deepStrictEqual(got, [{ pr: 2, head: sha('b') }]);
});

test('no more than max PRs go in one night, the newest ones', () => {
  const got = run([pr(1, { updatedAt: '2026-11-26T00:00:00Z' }), pr(2, { updatedAt: '2026-11-26T02:00:00Z' }), pr(3, { updatedAt: '2026-11-26T01:00:00Z' })], { max: 2 });
  assert.deepStrictEqual(got.map((p) => p.pr), [2, 3]);
});

test('a row with a number or a head that is not what GitHub gives is dropped, so nothing odd reaches a shell', () => {
  const got = run([pr('1; rm -rf /'), pr(0), pr(5, { headRefOid: 'main' }), pr(6, { headRefOid: sha('A') }), null, pr(7)]);
  assert.deepStrictEqual(got.map((p) => p.pr), [7]);
});

const PRELOAD = path.join(import.meta.dirname, '..', 'mutation-preload.ts');
const cli = (args, input) => spawnSync(process.execPath, ['--preload', PRELOAD, path.join(import.meta.dirname, '..', 'exhibit-nightly-plan.ts'), ...args], { input, encoding: 'utf8' });

test('an open PR updated exactly hours ago is still checked, and one a second older is not', () => {
  const edge = new Date(NOW - 48 * 3600 * 1000).toISOString();
  const older = new Date(NOW - 48 * 3600 * 1000 - 1000).toISOString();
  const got = run([pr(1, { state: 'OPEN', updatedAt: edge }), pr(2, { state: 'OPEN', updatedAt: older })]);
  assert.deepStrictEqual(got.map((p) => p.pr), [1]);
});

test('as a command it reads the list on stdin and prints JSON on one line', () => {
  const recent = pr(9, { updatedAt: '2099-01-01T00:00:00Z' });
  const ok = cli(['--hours', '2', '--max', '5'], JSON.stringify([recent]));
  assert.strictEqual(ok.status, 0);
  assert.strictEqual(ok.stdout, JSON.stringify({ prs: [{ pr: 9, head: sha('a') }], waiting: 0 }) + '\n');
  const old = pr(8, { updatedAt: '2020-01-01T00:00:00Z' });
  const capped = cli(['--max', '1', '--min-pr', '8'], JSON.stringify([old, recent, pr(7)]));
  assert.deepStrictEqual(JSON.parse(capped.stdout), { prs: [{ pr: 9, head: sha('a') }], waiting: 1 });
  assert.deepStrictEqual(JSON.parse(cli([], '').stdout), { prs: [], waiting: 0 }, 'an empty stdin is an empty list');
});

test('as a command the defaults are 48 hours, 30 PRs and PR 1, and --stored names a file of paths to skip', () => {
  const prs = [pr(1, { state: 'OPEN', updatedAt: '2099-01-01T00:00:00Z' }), pr(2, { state: 'OPEN', updatedAt: '2020-01-01T00:00:00Z' })];
  assert.deepStrictEqual(JSON.parse(cli([], JSON.stringify(prs)).stdout).prs.map((p) => p.pr), [1]);
  const many = Array.from({ length: 32 }, (_, i) => pr(i + 1));
  assert.deepStrictEqual([JSON.parse(cli([], JSON.stringify(many)).stdout).prs.length, JSON.parse(cli([], JSON.stringify(many)).stdout).waiting], [30, 2]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exhibit-stored-'));
  try {
    const file = path.join(dir, 'stored.txt');
    fs.writeFileSync(file, '\n  prs/1/' + sha('a') + '.json  \n\n');
    assert.deepStrictEqual(JSON.parse(cli(['--stored', file], JSON.stringify([pr(1), pr(2)])).stdout).prs.map((p) => p.pr), [2]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('as a command a number that is not a whole number of 1 or more is refused with status 2 and its name and value', () => {
  for (const [flag, value] of [['--hours', '0'], ['--max', '0'], ['--min-pr', '0'], ['--max', '1.5'], ['--hours', 'x'], ['--hours', '-3']]) {
    const bad = cli([flag, value], '[]');
    assert.strictEqual(bad.status, 2, flag + ' ' + value);
    assert.strictEqual(bad.stderr, flag + ' must be a whole number of 1 or more, not "' + value + '".\n');
    assert.strictEqual(bad.stdout, '');
  }
  assert.strictEqual(cli(['--hours', '1'], '[]').status, 0, 'one is allowed');
});
