// What counts as news on a PR, and which comments are settled (relay/pr-comments-plan.ts), decided from data.
import test from 'node:test';
import assert from 'node:assert';
import { trustedItem, isNews, inlineSettled, reviewSettled } from '../pr-comments-plan.ts';

// The comment that the Exhibit Action posted on https://github.com/bfalkowski/exhibit/pull/228 as github-actions[bot].
const SUMMARY = '<!-- exhibit:pr-summary -->\n### Exhibit: needs a person\n\nVerdict: **needs_person** at head commit `c36bfef`.\n\nShadow mode: nothing waits on this.\n\n**Gaps (1)**\n\n1. policy-change: missing.\n';
const item = (over) => ({ trusted: true, body: 'Finding: this breaks.', kind: 'c', url: 'u', state: null, ...over });
const news = (over?, own = []) => isNews({ own }, item(over));

test('the Exhibit summary comment is not news, and a comment with the mark elsewhere, or none, is', () => {
  assert.strictEqual(news({ body: SUMMARY }), false, 'the summary has no findings, so the Dev gets no news for it');
  assert.strictEqual(news({ body: SUMMARY.replace('<!-- exhibit:pr-summary -->\n', '') }), true, 'a bot comment without the mark can hold real findings');
  assert.strictEqual(news({ body: 'Earlier text.\n<!-- exhibit:pr-summary -->' }), true, 'only a comment that starts with the mark is skipped');
});
test('a review comment and a review are news, and one that is not trusted is not', () => {
  assert.strictEqual(news({ kind: 'i', body: 'Finding: this breaks when the list is empty.' }), true);
  assert.strictEqual(news({ kind: 'r', body: '## Review of a1b2c3d\n\nVerdict: fix', state: 'CHANGES_REQUESTED' }), true);
  assert.strictEqual(news({ trusted: false, body: '## Review of a1b2c3d\n\nVerdict: fix' }), false);
});
test('the Dev\'s reply, the told line, the ready line and its own links are not news', () => {
  assert.strictEqual(news({ body: '<!-- office:dev -->\nFixed.' }), false);
  assert.strictEqual(news({ body: '<!-- office:told-dev -->\nTold.' }), false);
  assert.strictEqual(news({ url: 'mine' }, ['mine']), false);
  assert.strictEqual(news({ url: 'other' }, ['mine']), true);
});
test('an empty COMMENTED review is not news, one with words or another state is', () => {
  assert.strictEqual(news({ kind: 'r', state: 'COMMENTED', body: '  \n' }), false);
  assert.strictEqual(news({ kind: 'r', state: 'COMMENTED', body: 'See inline.' }), true);
  assert.strictEqual(news({ kind: 'r', state: 'APPROVED', body: '' }), true);
  assert.strictEqual(news({ kind: 'c', state: 'COMMENTED', body: '' }), true);
});
test('the room\'s login, the Actions bot and an owner, member or collaborator are trusted, anyone else is not', () => {
  assert.strictEqual(trustedItem({ self: true, by: 'me', association: 'NONE' }), true);
  assert.strictEqual(trustedItem({ self: false, by: 'github-actions[bot]', association: 'NONE' }), true);
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) assert.strictEqual(trustedItem({ self: false, by: 'x', association }), true, association);
  for (const association of ['NONE', 'CONTRIBUTOR', 'FIRST_TIMER', undefined]) assert.strictEqual(trustedItem({ self: false, by: 'stranger', association }), false, String(association));
});

const thread = (id, over?) => ({ isResolved: false, isOutdated: false, comments: { nodes: [{ databaseId: id }] }, ...over });
test('an inline comment in a resolved or outdated thread is settled, and one in an open thread is not', () => {
  const threads = { nodes: [thread(1, { isResolved: true }), thread(2, { isOutdated: true }), thread(3)] };
  assert.strictEqual(inlineSettled(threads, '1'), true);
  assert.strictEqual(inlineSettled(threads, '2'), true);
  assert.strictEqual(inlineSettled(threads, '3'), false);
});
test('an inline comment that is in no thread is deleted, unless there is another page of threads', () => {
  assert.strictEqual(inlineSettled({ nodes: [thread(3)] }, '9'), true);
  assert.strictEqual(inlineSettled({ nodes: [thread(3)], pageInfo: { hasNextPage: false } }, '9'), true);
  assert.strictEqual(inlineSettled({ nodes: [thread(3)], pageInfo: { hasNextPage: true } }, '9'), false);
  assert.strictEqual(inlineSettled({ nodes: [null, { comments: null }, thread(3)] }, '3'), false, 'a bad node is skipped');
  assert.strictEqual(inlineSettled({ nodes: [{ isResolved: true, comments: { nodes: [{ databaseId: null }, null, { databaseId: 4 }] } }] }, 'null'), true, 'a comment with no id is not kept as one');
});
test('a review that is dismissed or answers 404 is settled, one still standing is not', () => {
  assert.strictEqual(reviewSettled({ state: 'DISMISSED' }), true);
  assert.strictEqual(reviewSettled({ notFound: true }), true);
  assert.strictEqual(reviewSettled({ state: 'CHANGES_REQUESTED' }), false);
  assert.strictEqual(reviewSettled({}), false);
});
