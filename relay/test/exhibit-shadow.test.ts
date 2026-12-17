// Exhibit runs on this repo's PRs once a night, in shadow mode: it stores a verdict for each PR and nothing
// waits on it (Exhibit in shadow mode). It posts no comment on a PR, because the room
// tells a Dev about every new comment. These checks keep the workflow nightly and quiet, keep the job that
// runs a PR's code away from any write token, and keep the Exhibit code pinned by commit, so a change to
// any of these shows here and goes to a person.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const REPO = path.join(import.meta.dirname, '..', '..');
const workflow = fs.readFileSync(path.join(REPO, '.github', 'workflows', 'exhibit.yml'), 'utf8');
const code = workflow.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

function job(name) {
  const m = code.match(new RegExp('^  ' + name + ':\\n([\\s\\S]*?)(?=^  \\w[\\w-]*:\\n|(?![\\s\\S]))', 'm'));
  assert.ok(m, 'the workflow has a ' + name + ' job');
  return m[1];
}

test('the workflow runs on a schedule and by hand, never on a pull request', () => {
  const on = code.match(/^on:\n((?: {2}.*\n|\n)+)/m);
  assert.ok(on, 'the workflow has an on: block');
  assert.match(on[1], /^ {2}schedule:\n {4}- cron: '\d+ \d+ \* \* \*'$/m);
  assert.match(on[1], /^ {2}workflow_dispatch:/m);
  assert.doesNotMatch(code, /pull_request/);
  assert.doesNotMatch(code, /^\s*push:/m);
});

test('no job gets a permission it does not name, and only the publish job writes', () => {
  assert.match(code, /^permissions: \{\}$/m);
  assert.match(job('plan'), /permissions:\n {6}contents: read\n {6}pull-requests: read\n/);
  assert.match(job('check'), /permissions:\n {6}contents: read\n/);
  assert.doesNotMatch(job('check'), /: write/);
  assert.match(job('publish'), /permissions:\n(?: {6}#.*\n)* {6}contents: write\n {4}steps:/);
  assert.strictEqual((code.match(/: write/g) || []).length, 1, 'one write permission in the whole workflow');
});

test('it posts nothing on a PR: no comment, no pull-requests write, no gh comment', () => {
  assert.doesNotMatch(code, /--comment|pull-requests: write|gh pr (comment|review)|gh api|issues: write/);
});

test('it uses no secret, and it is in shadow mode', () => {
  assert.doesNotMatch(code, /secrets\./);
  assert.match(job('check'), /exhibit\.ts" check [^\n]*--shadow/);
  assert.doesNotMatch(code, /--enforce|enforce: true/);
});

test('Exhibit is pinned by a full commit, fetched and checked in both jobs, never a tag, a branch, ./ or an Action', () => {
  const pin = code.match(/^ {2}EXHIBIT_COMMIT: ([0-9a-f]{40})$/m);
  assert.ok(pin, 'EXHIBIT_COMMIT is a 40-character commit');
  const uses = [...code.matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.ok(!uses.some((u) => u.startsWith('./') || u.startsWith('bfalkowski/')), 'no step uses ./ or the Exhibit Action');
  for (const name of ['check', 'publish']) {
    assert.match(job(name), /git fetch -q --depth 1 https:\/\/github\.com\/bfalkowski\/exhibit\.git "\$EXHIBIT_COMMIT"/, name + ' fetches the pinned commit');
    assert.match(job(name), /test "\$\(git rev-parse HEAD\)" = "\$EXHIBIT_COMMIT"/, name + ' checks that it got that commit');
  }
  assert.ok(workflow.includes(pin[1]), 'the comment names the release of that commit');
});

test('the publish job runs after a failed check job but never after a failed plan', () => {
  const cond = code.match(/^ {4}if: \$\{\{ (!cancelled\(\)[^\n]*) \}\}$/m);
  assert.ok(cond && job('publish').includes(cond[0]), 'the publish job has the !cancelled() condition');
  assert.match(cond[1], /needs\.plan\.result == 'success'/, 'a failed plan has an empty count, so its result must be named');
  assert.match(cond[1], /needs\.plan\.outputs\.count != '0'/);
});

test('the publish job runs no code from a PR, and checks each exhibit against the plan before it stores it', () => {
  const publish = job('publish');
  assert.doesNotMatch(publish, /refs\/pull|pr\/\$/);
  assert.match(publish, /e\.pr === Number\(pr\) && e\.head === head/);
  assert.match(publish, /String\(e\.repo\)\.toLowerCase\(\) === repo\.toLowerCase\(\)/);
  assert.match(publish, /publish --evidence "\$dir\/evidence\.json" --pr "\$pr" --repo "\$GITHUB_REPOSITORY" --head "\$head"/, 'Exhibit also refuses an exhibit for another PR, repo or head');
});

test('the check job takes a PR number and head only from the plan, in env, never pasted into a script', () => {
  const check = job('check');
  const lines = check.split('\n').filter((l) => l.includes('${{ matrix.'));
  assert.ok(lines.length >= 3);
  for (const l of lines) assert.match(l.trim(), /^(PR|HEAD_SHA): \$\{\{ matrix\.(pr|head) \}\}$|^name: (Exhibit check PR|exhibit-)[^\n]*\$\{\{ matrix\.pr \}\}$/, 'matrix values are used only in env and names');
  assert.match(check, /PR: \$\{\{ matrix\.pr \}\}/);
});

test('evidence.yml is a version 3 policy that does not turn enforcement on', () => {
  const policy = fs.readFileSync(path.join(REPO, 'evidence.yml'), 'utf8');
  assert.match(policy, /^version: 3$/m);
  assert.match(policy, /^kinds:$/m);
  assert.doesNotMatch(policy, /merge_without_reading:\s*allowed/);
});

test('the plan lists every merged PR with no stored exhibit, says its cap and what waits, and the publish job says why a PR was not stored', () => {
  const plan = job('plan');
  assert.match(plan, /gh pr list --state merged --limit \d+ /);
  assert.doesNotMatch(plan.match(/gh pr list --state merged[^\n]*/)[0], /--search/, 'a merged PR is not limited to a window');
  assert.match(plan, /--max "\$MAX" --min-pr "\$EXHIBIT_FIRST_PR"/);
  assert.match(plan, /at most \$MAX a run\)\. \$waiting more/);
  assert.match(plan, /if: \$\{\{ failure\(\) \}\}/);
  const publish = job('publish');
  assert.match(publish, /2> "\$why"/);
  assert.match(publish, /nothing stored\. \$reason/);
  assert.match(publish, /\[ -d "\$dir" \] \|\| dir="\$RUNNER_TEMP\/exhibits"/, 'one artifact downloads without its folder');
});

test('a PR whose head moved is skipped with a warning, never failed', () => {
  const check = job('check');
  assert.match(check, /id: head\n/);
  assert.match(check, /::warning::PR \$PR got a new commit after the plan/);
  assert.match(check, /name: Exhibit check\n {8}if: \$\{\{ steps\.head\.outputs\.moved == 'false' \}\}/);
  assert.match(check, /name: Mark a PR that moved\n {8}id: mark\n/);
  assert.match(check, /::warning::PR \$PR: could not read its head after the check/);
  assert.match(check, /name: exhibit-moved-\$\{\{ matrix\.pr \}\}/);
  assert.match(check, /name: Show the summary\n {8}if: \$\{\{ !cancelled\(\) && steps\.head\.outputs\.moved != 'true' \}\}/);
  assert.match(job('publish'), /-f "\$RUNNER_TEMP\/exhibits\/exhibit-moved-\$pr\/moved" \] \|\| \[ "\$\(cat "\$RUNNER_TEMP\/exhibits\/moved" 2>\/dev\/null\)" = "\$pr" \]; then[\s\S]*?\n {14}continue\n/);
});

function storeScript() {
  const lines = workflow.split('\n');
  const at = lines.findIndex((l) => l.includes('- name: Store the exhibits'));
  assert.ok(at > 0, 'the workflow has a Store the exhibits step');
  const start = lines.findIndex((l, i) => i > at && l.trim() === 'run: |');
  const body = [];
  for (let i = start + 1; i < lines.length && (lines[i] === '' || lines[i].startsWith('          ')); i++) body.push(lines[i].slice(10));
  return body.join('\n');
}

test('the store step publishes each exhibit, reads the why file and the folder fallback, and skips a moved PR', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'exhibit-store-'));
  try {
    const head = (c) => c.repeat(40);
    const write = (rel, data) => { const f = path.join(tmp, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof data === 'string' ? data : JSON.stringify(data)); };
    const evidence = (pr, h, verdict = 'pass') => ({ pr, head: h, repo: 'Owner/Repo', verdict });
    write('exhibits/exhibit-1/evidence.json', evidence(1, head('a')));
    write('exhibits/exhibit-2/evidence.json', evidence(2, head('b')));
    write('exhibits/evidence.json', evidence(3, head('c'), 'concern'));
    write('exhibits/exhibit-4/evidence.json', evidence(4, head('e')));
    write('exhibits/exhibit-5/evidence.json', evidence(5, head('d')));
    write('exhibits/exhibit-moved-5/moved', '5');
    write('exhibits/exhibit-6/evidence.json', evidence(6, head('f')));
    write('exhibits/exhibit-7/evidence.json', '{not json');
    write('exhibit/bin/exhibit.ts', [
      "import fs from 'fs';",
      "const a = process.argv.slice(2);",
      "fs.appendFileSync(process.env.CALLS, a.join(' ') + '\\n');",
      "if (a[a.indexOf('--pr') + 1] === '2') { console.error('push refused'); process.exit(1); }",
    ].join('\n'));
    const plan = [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd'], [5, 'd'], [6, 'f'], [7, 'g']].map(([pr, c]) => ({ pr, head: head(c) }));
    const summary = path.join(tmp, 'summary.md');
    const calls = path.join(tmp, 'calls.txt');
    const res = spawnSync('bash', ['-c', storeScript()], {
      encoding: 'utf8',
      env: { ...process.env, PATH: path.dirname(process.execPath) + ':' + process.env.PATH, RUNNER_TEMP: tmp, GITHUB_STEP_SUMMARY: summary, GITHUB_REPOSITORY: 'owner/repo', PRS: JSON.stringify(plan), CALLS: calls },
    });
    assert.strictEqual(res.status, 1, res.stderr);
    const out = fs.readFileSync(summary, 'utf8');
    const called = fs.readFileSync(calls, 'utf8');
    assert.match(out, /- PR 1 at aaaaaaaaaaaa: pass\n/);
    assert.match(out, /- PR 3 at cccccccccccc: concern\n/, 'one artifact downloaded without its folder is read from the root');
    assert.match(out, /- PR 2 at bbbbbbbbbbbb: nothing stored\. push refused \n/, 'the why file holds what the CLI said');
    assert.match(out, /- PR 4 at dddddddddddd: nothing stored\. The exhibit is for PR 4 at eeeeeeeeeeee in Owner\/Repo, and the plan named PR 4 at dddddddddddd\. \n/);
    assert.match(out, /- PR 5 at dddddddddddd: skipped, the PR got a new commit/);
    assert.match(out, /- PR 7 at gggggggggggg: nothing stored\. The check wrote no exhibit\. \n/);
    assert.match(out, /A PR with nothing stored is planned again/);
    assert.deepStrictEqual(called.split('\n').filter(Boolean).map((l) => l.split(' ')[4]), ['1', '2', '3', '6'], 'the moved PR 5 and the bad exhibits 4 and 7 never reached the CLI');
    assert.match(called, /^publish --evidence \S+exhibit-1\/evidence\.json --pr 1 --repo owner\/repo --head a{40}$/m);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
