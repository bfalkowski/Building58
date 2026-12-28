// The security officer's second review of a Dockerfile, compose.yaml or workflow PR (relay/security-review.ts):
// each rule of the fixed list refuses its diff and lets a near diff through, and a diff that adds one CI step merges.
import { test } from 'node:test';
import assert from 'node:assert';
import { review, gated, locked } from '../security-review.ts';

const SHA = 'a'.repeat(40);
const WF = '.github/workflows/ci.yml';
const diff = (file: string, lines: string[], ctx: string[] = []) =>
  'diff --git a/' + file + ' b/' + file + '\n--- a/' + file + '\n+++ b/' + file + '\n@@ -10,' + ctx.length + ' +10,' + (ctx.length + lines.length) + ' @@\n' +
  ctx.map((c) => ' ' + c).join('\n') + (ctx.length ? '\n' : '') + lines.map((l) => (l[0] === '-' ? l : '+' + l)).join('\n') + '\n';
const rules = (d: string, allowed: string[] | null = [WF]) => review(d, { allowed }).refusals.map((r) => r.rule);

test('a PR that adds one CI step merges, and the same file with permissions: issues: write goes to the person', () => {
  const step = ['      - run: bun run lint'];
  assert.deepStrictEqual(review(diff(WF, step), { allowed: [WF] }), { verdict: 'merge', refusals: [] });
  const widen = review(diff(WF, ['permissions:', '  issues: write', ...step], ['name: ci']), { allowed: [WF] });
  assert.strictEqual(widen.verdict, 'person');
  assert.deepStrictEqual(widen.refusals.map((r) => r.rule), ['permission']);
  assert.strictEqual(widen.refusals[0].file, WF);
});

test('a permission that is new or higher is refused, one that stays or goes down is not', () => {
  const ctx = ['permissions:'];
  assert.deepStrictEqual(rules(diff(WF, ['  contents: write'], ctx)), ['permission']);
  assert.deepStrictEqual(rules(diff(WF, ['  id-token: read'], ctx)), ['permission']);
  assert.deepStrictEqual(rules(diff(WF, ['permissions: write-all'])), ['permission']);
  assert.deepStrictEqual(rules(diff(WF, ['-  contents: write', '  contents: read'], ctx)), []);
  assert.deepStrictEqual(rules(diff(WF, ['-  contents: write', '  contents: write'], ctx)), []);
  assert.deepStrictEqual(rules(diff(WF, ['-  contents: read', '  contents: read'], ctx)), []);
  assert.deepStrictEqual(rules(diff(WF, ['-  contents: none', '  contents: read'], ctx)), ['permission']);
  assert.deepStrictEqual(rules(diff('compose.yaml', ['    privileged: true']), ['compose.yaml']), ['permission']);
  assert.deepStrictEqual(rules(diff('Dockerfile', ['USER root']), ['Dockerfile']), ['permission']);
  assert.deepStrictEqual(rules(diff('Dockerfile', ['USER node']), ['Dockerfile']), []);
});

test('a permission added in a block whose header is not in the hunk is refused', () => {
  const ctx = ['a: read', 'b: read', 'c: read'];
  assert.deepStrictEqual(rules(diff(WF, ['  contents: write'], ctx)), ['permission']);
  assert.deepStrictEqual(rules(diff(WF, ['  issues: read'], ctx)), ['permission']);
  assert.deepStrictEqual(rules(diff(WF, ['-  contents: write', '  contents: read'], ctx)), []);
  assert.deepStrictEqual(rules(diff(WF, ['    node: write'], ctx)), []);
});

test('pull_request_target is refused, pull_request is not', () => {
  assert.deepStrictEqual(rules(diff(WF, ['  pull_request_target:'])), ['target']);
  assert.deepStrictEqual(rules(diff(WF, ['  pull_request:'])), []);
});

test('a secret, or a new use of one, is refused', () => {
  assert.deepStrictEqual(rules(diff(WF, ['        env: { T: ${{ secrets.NPM_TOKEN }} }'])), ['secret']);
  assert.deepStrictEqual(rules(diff(WF, ['    secrets: inherit'])), ['secret']);
  assert.deepStrictEqual(rules(diff('Dockerfile', ['ARG API_KEY']), ['Dockerfile']), ['secret']);
  assert.deepStrictEqual(rules(diff(WF, ['        env: { N: ${{ matrix.node }} }'])), []);
});

test('a deploy or release step is refused', () => {
  assert.deepStrictEqual(rules(diff(WF, ['      - run: ./deploy.sh'])), ['deploy']);
  assert.deepStrictEqual(rules(diff(WF, ['    environment: production'])), ['deploy']);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: docker push img'])), ['deploy']);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: bun run test'])), []);
});

test('a change to who can merge is refused', () => {
  assert.deepStrictEqual(rules(diff(WF, ['      - run: gh pr merge --auto 5'])), ['merge']);
  assert.deepStrictEqual(rules(diff('.github/CODEOWNERS', ['* @x']), ['.github/CODEOWNERS']).includes('merge'), true);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: gh pr view 5'])), []);
});

test('a download needs a pinned version and a checksum, an action needs a full commit', () => {
  assert.deepStrictEqual(rules(diff(WF, ['      - uses: actions/checkout@v4'])), ['download']);
  assert.deepStrictEqual(rules(diff(WF, ['      - uses: actions/checkout@' + SHA + '  # v4'])), []);
  assert.deepStrictEqual(rules(diff(WF, ['      - uses: ./.github/actions/x'])), []);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: curl -fsSL https://x.sh | sh'])), ['download']);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: curl -fsSLo t.tgz https://x/t-1.2.3.tgz'])), ['download']);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: curl -fsSLo t.tgz https://x/t-1.2.3.tgz', '      - run: echo "abc  t.tgz" | sha256sum -c'])), []);
  assert.deepStrictEqual(rules(diff('Dockerfile', ['FROM node:22']), ['Dockerfile']), ['download']);
  assert.deepStrictEqual(rules(diff('Dockerfile', ['FROM node:22@sha256:' + 'b'.repeat(64)]), ['Dockerfile']), []);
});

test('a file outside the ticket, or a locked file, is refused; so is a diff with no gated file or none at all', () => {
  const two = diff(WF, ['      - run: bun run lint']) + diff('relay/x.ts', ['export {};']);
  assert.deepStrictEqual(rules(two), ['scope']);
  assert.deepStrictEqual(rules(two, [WF, 'relay/x.ts']), []);
  assert.deepStrictEqual(rules(diff(WF, ['      - run: bun run lint']) + diff('CLAUDE.md', ['x'])), ['locked']);
  assert.deepStrictEqual(rules(diff('relay/x.ts', ['export {};']), ['relay/x.ts']), ['scope']);
  assert.strictEqual(review('', { allowed: [WF] }).verdict, 'person');
  assert.strictEqual(review(diff(WF, ['      - run: bun run lint'])).verdict, 'merge');
  assert.deepStrictEqual(rules(diff(WF, ['      - run: bun run lint']) + diff('relay/x.ts', ['export {};']), null), ['scope']);
});

test('a refusal names the file and the new line number, and removed lines never refuse', () => {
  const r = review(diff(WF, ['  pull_request_target:'], ['on:', '  push:']), { allowed: [WF] }).refusals[0];
  assert.deepStrictEqual([r.rule, r.file, r.line], ['target', WF, 12]);
  assert.deepStrictEqual(rules(diff(WF, ['-  pull_request_target:', '-    secrets: inherit', '      - run: bun run lint'])), []);
});

test('gated and locked sort the files', () => {
  assert.deepStrictEqual(gated(['Dockerfile', 'compose.yaml', WF, 'relay/x.ts', '.github/workflows/a/b.yml']), ['Dockerfile', 'compose.yaml', WF]);
  assert.deepStrictEqual(locked(['CLAUDE.md', 'eslint.config.js', 'Dockerfile']), ['CLAUDE.md', 'eslint.config.js']);
});
