// The revert of the merge that turned main red (relay/main-revert-plan.ts), on made-up data: no revert before the wait,
// none while a fix PR is open with a green pipeline, none for a protected file, one for a red with no fix, and the same
// culprit is never reverted twice.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const test = require('node:test');
const assert = require('node:assert');
const plan = require('../main-revert-plan.ts');
const config = require('../config.ts');

const MIN = 60000;
const T0 = Date.parse('2026-12-06T10:33:00Z');
const red = { url: 'https://github.com/acme/widgets/actions/runs/42', workflow: 'CI', at: '2026-12-06T10:33:00Z', tests: { names: ['the Lobby is the start'], files: ['lobby.test.js'] } };
const green = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS', workflowName: 'CI', startedAt: '2026-12-06T10:40:00Z' }];
const base = (o?) => Object.assign({ red, culprit: { sha: 'c'.repeat(40), pr: 1571, title: 'Let the person start a review', run: red.url }, now: T0 + 31 * MIN, waitMs: 30 * MIN, files: ['relay/reviews.ts'], fixPrs: [], done: [] }, o);

test('no revert before the wait is over, and one after', () => {
  assert.strictEqual(plan.judge(base({ now: T0 + 29 * MIN })).act, 'wait');
  assert.strictEqual(plan.judge(base()).act, 'revert');
});

test('a fix PR open with a green pipeline stops the revert, one that is red or pending does not', () => {
  assert.strictEqual(plan.judge(base({ fixPrs: [{ url: 'u', rollup: green }] })).act, 'wait');
  assert.strictEqual(plan.judge(base({ fixPrs: [{ url: 'u', rollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-06T10:40:00Z' }] }] })).act, 'revert');
  assert.strictEqual(plan.judge(base({ fixPrs: [{ url: 'u', rollup: [] }] })).act, 'revert');
});

test('the same culprit is reverted once, even after a second red run', () => {
  assert.strictEqual(plan.judge(base({ done: ['c'.repeat(40)] })).act, 'none');
});

test('a merge that changes CLAUDE.md, the constitution or a workflow is left to the person', () => {
  for (const f of ['CLAUDE.md', 'docs/constitution.md', '.github/workflows/ci.yml']) {
    const d = plan.judge(base({ files: ['relay/a.ts', f] }));
    assert.strictEqual(d.act, 'person', f);
    assert.ok(d.why.includes(f), d.why);
  }
  assert.strictEqual(plan.judge(base({ files: ['docs/constitution.md.bak'] })).act, 'revert', 'only the exact file');
});

test('a red with no merge to blame, or an unreadable time, waits', () => {
  assert.strictEqual(plan.judge(base({ culprit: null })).act, 'none');
  assert.strictEqual(plan.judge(base({ red: Object.assign({}, red, { at: 'x' }) })).act, 'wait');
});

test('the culprit is the oldest failing run after the last pass', () => {
  const r = (id, ok, at) => ({ databaseId: id, workflowName: 'CI', status: 'completed', conclusion: ok ? 'success' : 'failure', headSha: String(id).repeat(40).slice(0, 40), event: 'push', createdAt: at, url: 'u' + id });
  const runs = [r(5, false, '2026-12-06T12:50:00Z'), r(4, false, '2026-12-06T12:00:00Z'), r(3, false, '2026-12-06T10:33:00Z'), r(2, true, '2026-12-06T09:00:00Z'), r(1, false, '2026-12-06T08:00:00Z')];
  const found = plan.firstRed(runs, 'CI');
  assert.strictEqual(found.red.databaseId, 3);
  assert.strictEqual(found.passed.databaseId, 2);
  assert.strictEqual(plan.firstRed([r(5, false, '2026-12-06T12:50:00Z')], 'CI'), null, 'no run before it passed: nothing to name');
});

test('the PR number comes from the merge commit message, and a squash or a plain commit has none', () => {
  assert.strictEqual(plan.prOf('Merge pull request #1571 from a/task/x\n\n1256: Let the person'), 1571);
  assert.strictEqual(plan.prOf('1256: Let the person (#1571)'), null);
  assert.strictEqual(plan.titleOf('Merge pull request #1571 from a/task/x\n\n1256: Let the person'), '1256: Let the person');
});

test('the PR body names the run, the failing checks and the reverted PR; the ticket names the test and the change', () => {
  const body = plan.body(base().culprit, red, { url: 'https://github.com/acme/widgets/actions/runs/40' }, ['pipeline']);
  for (const s of [red.url, 'pipeline', '#1571', 'actions/runs/40']) assert.ok(body.includes(s), s);
  const f = plan.filing(base().culprit, red, 'https://github.com/acme/widgets/pull/1600');
  assert.deepStrictEqual([f.title, f.priority], ['Re-land Let the person start a review', 'high']);
  for (const s of ['the Lobby is the start', 'pull/1600', '#1571']) assert.ok(f.text.includes(s), s);
  assert.strictEqual(plan.branchOf(1571, '42'), 'revert-1571-42');
});

const HEAD = 'a'.repeat(40);
const PASS = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const FAIL = [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'FAILURE' }];
const prOf = (o?) => Object.assign({ state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: PASS, body: 'x'.repeat(200) }, o);
const said = (kind, o?) => Object.assign({ kind, commit: HEAD, posted: 'https://github.com/acme/widgets/pull/9#issuecomment-1' }, o);
const step = (o?) => plan.mergeStep(Object.assign({ pr: prOf(), files: ['relay/a.ts'], verdict: said('merge'), rounds: 1, maxRounds: 3 }, o));

test('a revert PR with a green pipeline and a review that says merge is merged', () => {
  assert.strictEqual(step().act, 'merge');
});

test('a revert PR with a red or pending pipeline is not merged', () => {
  assert.notStrictEqual(step({ pr: prOf({ statusCheckRollup: FAIL }) }).act, 'merge');
  assert.strictEqual(step({ pr: prOf({ statusCheckRollup: FAIL }) }).act, 'person');
  assert.strictEqual(step({ pr: prOf({ statusCheckRollup: [] }) }).act, 'wait');
});

test('a revert PR with no review, a fix review, or a review of an older head is not merged and has no Dev to bring back', () => {
  assert.strictEqual(step({ verdict: null }).act, 'wait');
  const fix = step({ verdict: said('fix') });
  assert.strictEqual(fix.act, 'person');
  assert.strictEqual(fix.reason, 'review-says-fix');
  assert.strictEqual(step({ verdict: said('merge', { commit: 'b'.repeat(40) }) }).act, 'person');
  assert.strictEqual(step({ pr: prOf({ mergeStateStatus: 'DIRTY' }) }).act, 'person');
});

test('a revert PR that changes CLAUDE.md, the constitution or a workflow is never merged', () => {
  for (const f of ['CLAUDE.md', 'docs/constitution.md', '.github/workflows/ci.yml', 'eslint.config.js']) {
    const d = step({ files: ['relay/a.ts', f] });
    assert.strictEqual(d.act, 'person', f);
    assert.strictEqual(d.reason, 'protected-file', f);
  }
});

test('a revert PR that is not open is done or left to the person, and its files unread wait', () => {
  assert.strictEqual(step({ pr: prOf({ state: 'MERGED' }) }).act, 'done');
  assert.strictEqual(step({ pr: prOf({ state: 'CLOSED' }) }).act, 'person');
  assert.strictEqual(step({ files: null }).act, 'wait');
});

test('a revert PR pushed to after its review, or with an open round gate, goes to the person', () => {
  assert.strictEqual(step({ verdict: said('merge', { commit: 'b'.repeat(40) }) }).act, 'person');
  assert.strictEqual(step({ verdict: said('merge', { gateOpen: true }) }).act, 'person');
});

test('the way back is 60 minutes by default: nothing at 59, a revert at 61, and none when a person is to decide', () => {
  const waitMs = config.get('revertRedMainMinutes') * MIN;
  assert.strictEqual(waitMs, 60 * MIN);
  assert.strictEqual(plan.judge(base({ waitMs, now: T0 + 59 * MIN })).act, 'wait');
  assert.strictEqual(plan.judge(base({ waitMs, now: T0 + 61 * MIN })).act, 'revert');
  assert.strictEqual(plan.judge(base({ waitMs, now: T0 + 61 * MIN, files: ['CLAUDE.md'] })).act, 'person');
});
