// Jams 394, 610 and 632 (ticket 711): a Dev answered a review by fixing only the PR body with gh pr edit, pushed no
// commit and posted no comment, so the room saw no answer and started no follow-up review. The hook now says a
// gh pr edit that set the body worked, the way it says a gh pr comment did.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { editedTo, summarize } = require('../office-hook.js');

const PR = 'https://github.com/acme/widgets/pull/7';

test('gh pr edit that set the body, and printed the PR link, is an edit of that PR', () => {
  assert.deepStrictEqual(editedTo('gh pr edit 7 --body-file body.md', { stdout: PR + '\n' }), { pr: 7, repo: 'acme/widgets', marked: true });
  assert.deepStrictEqual(editedTo('cd w && gh pr edit -b "new text" ' + PR, PR), { pr: 7, repo: 'acme/widgets', marked: false });
});

test('an edit of the title or labels, a body that was not set, or a mention is not an answer', () => {
  assert.strictEqual(editedTo('gh pr edit 7 --title "T"', { stdout: PR }), null);
  assert.strictEqual(editedTo('gh pr edit 7 --add-label x', { stdout: PR }), null);
  assert.strictEqual(editedTo('gh pr edit 7 --body-file b.md', { stdout: 'failed' }), null);
  assert.strictEqual(editedTo('echo "gh pr edit 7 --body x"', { stdout: PR }), null);
  assert.strictEqual(editedTo('gh pr view 7 --body', { stdout: PR }), null);
});

test('the summary carries the edit only after a tool ran', () => {
  const ev = { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'gh pr edit 7 --body-file b.md' }, tool_response: { stdout: PR } };
  assert.deepStrictEqual(summarize(ev).edited, { pr: 7, repo: 'acme/widgets', marked: true });
  assert.strictEqual(summarize(Object.assign({}, ev, { hook_event_name: 'PreToolUse' })).edited, undefined);
});

test('a post or edit says whether its text carries the Dev mark (PR 445)', () => {
  const comment = (cmd) => summarize({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: cmd }, tool_response: { stdout: PR + '#issuecomment-5\n' } }).posted;
  assert.strictEqual(comment('gh pr comment 7 --body "<!-- office:dev --> done"').marked, true);
  assert.strictEqual(comment('gh pr comment 7 --body "done"').marked, false);
  assert.strictEqual(comment('gh pr comment 7 --body-file note.md').marked, true, 'a file body cannot be read, so it counts');
});
