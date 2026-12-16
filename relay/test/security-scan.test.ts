// The weekly security scan (ticket 1453): the workflow check, the image pin age, the history secret scan and the
// workflow's wiring. The fake key is put together at run time so that this file does not trip the secret check.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { checkWorkflow, checkWorkflows, checkImage, pins, MAX_DAYS } from '../security-scan.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SHA = 'a'.repeat(40);
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';
const wf = (jobs: string, top = 'permissions:\n  contents: read\n') => 'name: t\non: push\n' + top + 'jobs:\n' + jobs;
const job = (body: string, perms = '') => '  a:\n    runs-on: x\n' + perms + '    steps:\n' + body;

test('the workflows in this repo pass', () => {
  assert.deepStrictEqual(checkWorkflows(path.join(ROOT, '.github', 'workflows')), []);
});

test('an action not pinned to a commit is a finding, and a pinned, local or digest one is not', () => {
  const bad = checkWorkflow('t.yml', wf(job('      - uses: actions/checkout@v4\n      - uses: actions/cache@main\n')));
  assert.strictEqual(bad.length, 2);
  assert.match(bad[0], /actions\/checkout@v4 is not pinned/);
  const short = checkWorkflow('t.yml', wf(job('      - uses: actions/checkout@' + SHA.slice(0, 7) + '\n')));
  assert.strictEqual(short.length, 1);
  const ok = wf(job('      - uses: actions/checkout@' + SHA + '  # v4\n      - uses: ./local\n      - uses: docker://alpine@sha256:' + 'b'.repeat(64) + '\n'));
  assert.deepStrictEqual(checkWorkflow('t.yml', ok), []);
  assert.strictEqual(checkWorkflow('t.yml', wf('  a:\n    uses: o/r/.github/workflows/x.yml@main\n')).length, 1);
});

test('a job with no permissions is a finding unless the file sets them at the top, and write-all always is', () => {
  const body = job('      - run: echo hi\n');
  assert.deepStrictEqual(checkWorkflow('t.yml', wf(body, '')).length, 1);
  assert.deepStrictEqual(checkWorkflow('t.yml', wf(body)), []);
  assert.deepStrictEqual(checkWorkflow('t.yml', wf(job('      - run: echo hi\n', '    permissions: {}\n'), '')), []);
  assert.strictEqual(checkWorkflow('t.yml', wf(job('      - run: echo hi\n', '    permissions: write-all\n'))).length, 1);
  assert.strictEqual(checkWorkflow('t.yml', wf(body, 'permissions: write-all\n')).length, 1);
});

test('text from a pull request, an issue or a comment in a run step is a finding, and in env it is not', () => {
  for (const ref of ['github.event.pull_request.title', 'github.event.issue.body', 'github.event.comment.body', 'github.head_ref', 'github.event.pull_request.head.ref', 'github.event.head_commit.message', 'github.event.review.body']) {
    const found = checkWorkflow('t.yml', wf(job('      - run: echo "${{ ' + ref + ' }}"\n')));
    assert.strictEqual(found.length, 1, ref);
    assert.match(found[0], /text from outside/);
  }
  const safe = job('      - run: echo "$T $N ${{ github.sha }} ${{ github.event.pull_request.number }} ${{ github.event_name }}"\n        env:\n          T: ${{ github.event.pull_request.title }}\n          N: ${{ github.head_ref }}\n');
  assert.deepStrictEqual(checkWorkflow('t.yml', wf(safe)), []);
});

test('a file that is not YAML is a finding, and an empty folder is one', () => {
  assert.strictEqual(checkWorkflow('t.yml', 'a: [unclosed\n').length, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-scan-'));
  try { assert.strictEqual(checkWorkflows(dir).length, 1); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const DIGEST = 'sha256:' + 'c'.repeat(64);
const DOCKERFILE = 'FROM debian:bookworm-slim@' + DIGEST + '\nRUN true\n';
const NOW = new Date('2026-12-16T00:00:00Z');
const registry = (created: string | null, status = 200) => async (url: string) => url.includes('auth.docker.io')
  ? { status: 200, json: async () => ({ token: 't' }) }
  : { status, json: async () => ({ manifests: [{ annotations: created ? { 'org.opencontainers.image.created': created } : {} }] }) };

test('the pin age: within the limit passes, over it is a finding', async () => {
  assert.deepStrictEqual(await checkImage(DOCKERFILE, registry('2026-11-23T00:00:00Z'), NOW), []);
  const old = new Date(NOW.getTime() - (MAX_DAYS + 1) * 86400000).toISOString();
  const found = await checkImage(DOCKERFILE, registry(old), NOW);
  assert.strictEqual(found.length, 1);
  assert.match(found[0], new RegExp((MAX_DAYS + 1) + ' days ago'));
  assert.deepStrictEqual(await checkImage(DOCKERFILE, registry(new Date(NOW.getTime() - MAX_DAYS * 86400000).toISOString()), NOW), []);
});

test('an image with no digest, a registry that fails and a pin with no date are findings, so the check never passes unlooked', async () => {
  assert.match((await checkImage('FROM debian:bookworm-slim\n', registry('2026-11-23T00:00:00Z'), NOW))[0], /not pinned by digest/);
  assert.match((await checkImage(DOCKERFILE, registry(null, 404), NOW))[0], /could not check/);
  assert.match((await checkImage(DOCKERFILE, registry(null), NOW))[0], /no org.opencontainers.image.created/);
  assert.match((await checkImage(DOCKERFILE, async () => { throw new Error('offline'); }, NOW))[0], /offline/);
  assert.match((await checkImage('FROM ghcr.io/o/r@' + DIGEST + '\n', registry('2026-11-23T00:00:00Z'), NOW))[0], /only Docker Hub/);
  assert.strictEqual((await checkImage('RUN true\n', registry(null), NOW)).length, 1);
});

test('FROM lines: a stage name and scratch are not images', () => {
  assert.deepStrictEqual(pins('FROM --platform=x node:20@' + DIGEST + ' AS build\nFROM build\nFROM scratch\nFROM a/b:1\n'), [{ image: 'node:20', digest: DIGEST }, { image: 'a/b:1', digest: null }]);
});

test('the history scan finds a key that was added and then removed, and names the commit and file, not the key', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'office-scan-hist-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
    const scan = () => spawnSync('bun', [path.join(ROOT, '.githooks', 'check-secrets.js'), '--history'], { cwd: repo, encoding: 'utf8' });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'nothing\n');
    git('add', '-A'); git('commit', '-qm', 'one');
    assert.strictEqual(scan().status, 0);
    git('checkout', '-q', '-b', 'side');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'key ' + AWS + '\n');
    git('commit', '-qam', 'add');
    const bad = git('rev-parse', 'HEAD').slice(0, 10);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'nothing\n');
    git('commit', '-qam', 'remove');
    git('checkout', '-q', 'main');
    const r = scan();
    assert.strictEqual(r.status, 1, 'the key is on a branch other than the one checked out, and not in any file now');
    assert.ok(r.stderr.includes(bad + ' a.txt:1: an AWS access key'), r.stderr);
    assert.ok(!r.stderr.includes(AWS));
    const files = spawnSync('bun', [path.join(ROOT, '.githooks', 'check-secrets.js'), '--all'], { cwd: repo, encoding: 'utf8' });
    assert.strictEqual(files.status, 0, 'the file scan alone does not see it');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('a line in the allowed file silences that commit and line only', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'office-scan-allow-'));
  try {
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
    const scan = (allowed: string) => {
      const list = path.join(repo, '..', path.basename(repo) + '.txt');
      fs.writeFileSync(list, allowed);
      try { return spawnSync('bun', [path.join(ROOT, '.githooks', 'check-secrets.js'), '--history'], { cwd: repo, encoding: 'utf8', env: { ...process.env, HISTORY_ALLOWED: list } }); } finally { fs.rmSync(list, { force: true }); }
    };
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'x\nkey ' + AWS + '\n');
    git('add', '-A'); git('commit', '-qm', 'add');
    const sha = git('rev-parse', 'HEAD').trim().slice(0, 10);
    assert.strictEqual(scan('').status, 1);
    assert.strictEqual(scan('# a comment\n' + sha + ' a.txt:2\n').status, 0, 'the commit and line as --history prints them');
    assert.strictEqual(scan(sha + ' a.txt:1\n').status, 1, 'another line');
    assert.strictEqual(scan('0'.repeat(10) + ' a.txt:2\n').status, 1, 'another commit');
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
