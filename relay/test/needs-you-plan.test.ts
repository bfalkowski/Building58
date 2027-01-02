// What needs the person (relay/needs-you-plan.ts), one kind of item at a time, from plain state.
import test from 'node:test';
import assert from 'node:assert';
import { listOf, KINDS, writeLine, severityOf, SEVERITY, WHY } from '../needs-you-plan.ts';
import { mergesSince } from '../merged-at.ts';

const PR = 'https://github.com/o/r/pull/12';
const seat = (o?) => Object.assign({ terminal: 'aaaaaaaaaaaa', who: 'Ada', role: 'Dev', live: 'idle', cause: null, message: null, screen: null, task: null, stuckWhy: null }, o);
const task = (o?) => Object.assign({ id: 'k1', ticket: 'T-5', title: 'Fix it', state: 'building', pr: null, prOpen: null, owner: null, note: null, reviewRuns: false, handedOver: null, onlyYouMerge: null }, o);
const kinds = (items) => items.map((i) => i.kind);

test('a task whose checkout holds iCloud copies: name them, with a Move them away button', () => {
  const t = task({ pr: PR, prOpen: true, copies: ['relay/autopilot 2.js', 'a 2.txt'] });
  const [item] = listOf({ seats: [], tasks: [t] });
  assert.strictEqual(item.kind, 'copies');
  assert.match(item.line, /^Move away 2 iCloud copies in the checkout of T-5: relay\/autopilot 2\.js, a 2\.txt\. .* The merge hold and lint ignore them\. Press Move them away\./);
  assert.deepStrictEqual(item.link, { ticket: 'T-5', moveCopies: 'k1' });
  assert.match(listOf({ seats: [], tasks: [task({ pr: PR, prOpen: true, copies: ['a 2.txt'] })] })[0].line, /^Move away 1 iCloud copy in /);
  assert.match(listOf({ seats: [], tasks: [task({ pr: PR, prOpen: true, copies: [1, 2, 3, 4, 5, 6, 7].map((n) => 'f' + n + ' 2.js') })] })[0].line, /f5 2\.js and 2 more\./);
  assert.deepStrictEqual(listOf({ seats: [], tasks: [task({ pr: PR, prOpen: true, copies: [] })] }), []);
  assert.strictEqual(listOf({ seats: [], tasks: [task({ pr: PR, prOpen: true, copies: ['a 2.txt'], state: 'waiting_on_you' })] })[0].kind, 'waiting', 'a bigger item for the task comes first');
});

test('nothing needs the person: the list is empty', () => {
  assert.deepStrictEqual(listOf({ seats: [], tasks: [] }), []);
  assert.deepStrictEqual(listOf({}), []);
  const working = seat({ live: 'working', task: 'k1' });
  assert.deepStrictEqual(listOf({ seats: [working], tasks: [task({ owner: working.terminal })] }), []);
});

test('a session that asks for permission: approve it, at its seat', () => {
  const [item, ...rest] = listOf({ seats: [seat({ role: 'Lead', live: 'waiting', message: 'Claude needs your permission to use Bash' })] });
  assert.deepStrictEqual(rest, []);
  assert.strictEqual(item.kind, 'permission');
  assert.strictEqual(item.who, 'Ada');
  assert.strictEqual(item.line, 'Approve or deny the request from Ada: Claude needs your permission to use Bash');
  assert.deepStrictEqual(item.link, { terminal: 'aaaaaaaaaaaa' });
});

test('a session that waits on an answer, or shows a question on its screen: answer it', () => {
  const asked = listOf({ seats: [seat({ live: 'waiting', message: 'Claude has a question' })] })[0];
  assert.strictEqual(asked.kind, 'question');
  assert.strictEqual(asked.line, 'Answer Ada: Claude has a question');
  const menu = listOf({ seats: [seat({ live: 'working', screen: 'menu' })] })[0];
  assert.strictEqual(menu.kind, 'question');
  assert.strictEqual(menu.line, 'Answer the question on the screen of Ada.');
  const words = listOf({ seats: [seat({ live: 'idle', screen: 'menu', menu: { text: 'Which database first?', choices: ['1. Orders', '2. Customers'] } })] })[0];
  assert.strictEqual(words.line, 'Answer the question on the screen of Ada: Which database first? Choices: 1. Orders | 2. Customers');
  const trust = listOf({ seats: [seat({ live: 'idle', screen: 'trust' })] })[0];
  assert.strictEqual(trust.line, 'Answer the question on the screen of Ada: does it trust this folder?');
  assert.deepStrictEqual(listOf({ seats: [seat({ live: 'gone', screen: 'menu' })] }), [], 'an ended session asks nothing');
});

test('a session the relay told something that did not start: open it', () => {
  const [item] = listOf({ seats: [seat({ live: 'stuck', cause: 'told', stuckWhy: 'its prompt is still in its box' })] });
  assert.strictEqual(item.kind, 'stuck');
  assert.strictEqual(item.line, 'Open the session of Ada: the relay told it something and it did not start, its prompt is still in its box.');
  assert.deepStrictEqual(listOf({ seats: [seat({ live: 'stuck', cause: 'silent' })] }), [], 'a silent turn may still be thinking');
});

test('a saved message that has waited long for a running session: open that session, with why', () => {
  const wait = (o?) => Object.assign({ terminal: 'aaaaaaaaaaaa', who: 'Ada', minutes: 17, why: 'its screen shows no prompt' }, o);
  const [item] = listOf({ seats: [seat({ role: 'Lead' })], waits: [wait()] });
  assert.strictEqual(item.kind, 'undelivered');
  assert.strictEqual(item.who, 'Ada');
  assert.strictEqual(item.line, 'Open the session of Ada: a message from the relay has waited 17 minutes for it and is not typed in, because its screen shows no prompt.');
  assert.deepStrictEqual(item.link, { terminal: 'aaaaaaaaaaaa' });
  assert.strictEqual(item.task, null, 'not on the Board');
  assert.deepStrictEqual(kinds(listOf({ waits: [wait(), wait({ minutes: 20 })] })), ['undelivered'], 'one item for one session');
  const asked = listOf({ seats: [seat({ live: 'waiting', message: 'Pick one' })], waits: [wait()] });
  assert.deepStrictEqual(kinds(asked), ['question'], 'a session with another item gives no second one');
});

test('a Dev that stopped with no PR: prompt it', () => {
  const dev = seat({ task: 'k1' });
  const [item] = listOf({ seats: [dev], tasks: [task({ owner: dev.terminal })] });
  assert.strictEqual(item.kind, 'prompt');
  assert.strictEqual(item.ticket, 'T-5');
  assert.strictEqual(item.line, 'Prompt Ada: it stopped on T-5 with no PR.');
  assert.deepStrictEqual(item.link, { terminal: dev.terminal });
  assert.strictEqual(listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, state: 'changes_requested' })] })[0].kind, 'prompt');
  assert.deepStrictEqual(listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, pr: PR })] }), [], 'one with a PR waits on its review');
  assert.deepStrictEqual(listOf({ seats: [seat({ task: 'k1', live: 'job' })], tasks: [task({ owner: dev.terminal })] }), [], 'one with a command still running is busy');
  assert.deepStrictEqual(listOf({ seats: [seat({ task: 'k1', role: 'reviewer' })], tasks: [task({ owner: dev.terminal })] }), [], 'only a Dev');
  assert.strictEqual(listOf({ seats: [seat({ task: 'k1', spoke: false })], tasks: [task({ owner: dev.terminal })] })[0].line, 'Prompt Ada: it has not started on T-5.', 'its brief never went in');
  assert.deepStrictEqual(listOf({ seats: [seat({ task: 'k1', spoke: false, fresh: true })], tasks: [task({ owner: dev.terminal })] }), [], 'one that just started gets its brief first');
  assert.deepStrictEqual(listOf({ seats: [seat({ task: 'k1', continuing: true })], tasks: [task({ owner: dev.terminal })] }), [], 'the relay still has a continue prompt for it after a restart');
});

test('a task whose session ended before a PR: bring it back', () => {
  const [item] = listOf({ tasks: [task()] });
  assert.strictEqual(item.kind, 'gone');
  assert.strictEqual(item.who, 'Worker on T-5');
  assert.strictEqual(item.line, 'Bring back the worker on T-5, or move its card: its session ended with no PR.');
  assert.deepStrictEqual(item.link, { ticket: 'T-5' });
  assert.deepStrictEqual(listOf({ tasks: [task({ pr: PR, state: 'in_review' })] }), [], 'a Dev may leave once its PR is open');
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'done' })] }), []);
});

test('a PR Autopilot handed over stays a decision after review news moves its task out of Waiting on you', () => {
  const held = 'Its Dev says a finding is a bug: https://github.com/o/r/pull/12#issuecomment-1';
  const [item] = listOf({ tasks: [task({ state: 'changes_requested', pr: PR, handedOver: held })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.line, 'Decide on PR #12 (T-5): ' + held);
});

test('a handed-over PR that merged or closed on GitHub is no decision, with its card still in Changes requested', () => {
  const held = 'Its Dev says a finding is a bug: https://github.com/o/r/pull/12#issuecomment-1';
  assert.strictEqual(listOf({ tasks: [task({ state: 'changes_requested', pr: PR, prOpen: true, handedOver: held })] })[0].kind, 'handed-over');
  for (const extra of [{}, { outOfReviews: true }, { reviewedSince: { kind: 'merge', commit: 'abcdef1234', url: '', current: true } }]) {
    assert.deepStrictEqual(listOf({ tasks: [task({ state: 'changes_requested', pr: PR, prOpen: false, handedOver: held, ...extra })] }), []);
  }
});

test('a hand-over whose Dev says a finding is a bug offers Fix it, and no other hand-over does', () => {
  const held = 'Its Dev says a finding the review marked non-blocking is a bug: https://github.com/o/r/pull/12#issuecomment-1';
  const [bug] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: held, devSaysBug: true })] });
  assert.deepStrictEqual(bug.link, { url: PR, fix: 'k1' });
  const [rounds] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: 'Review 2 still asks for fixes.' })] });
  assert.deepStrictEqual(rounds.link, { url: PR });
});

test('a PR Autopilot handed over: decide on it, with its reason', () => {
  const dev = seat({ task: 'k1' });
  const [item] = listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, state: 'waiting_on_you', pr: PR, handedOver: 'Its Dev says a finding is a bug: https://github.com/o/r/pull/12#issuecomment-1' })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.who, 'Ada');
  assert.strictEqual(item.line, 'Decide on PR #12 (T-5): Its Dev says a finding is a bug: https://github.com/o/r/pull/12#issuecomment-1');
  assert.deepStrictEqual(item.link, { url: PR });
  assert.strictEqual(item.pr, PR);
});

test('a PR whose automatic review could not start: get a review, with the reason (T-350)', () => {
  const why = 'Could not fetch https://github.com/o/r/pull/12: fatal: bad object refs/heads/x The broken ref is the file /r/.git/refs/heads/x.';
  const [item] = listOf({ tasks: [task({ state: 'in_review', pr: PR, prOpen: true, reviewFailed: why })] });
  assert.strictEqual(item.kind, 'review');
  assert.strictEqual(item.line, 'Get a review of PR #12 (T-5): its automatic review could not start, and the relay stopped trying. ' + why);
  assert.deepStrictEqual(item.link, { url: PR });
  const dev = seat({ task: 'k1' });
  assert.deepStrictEqual(listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, state: 'waiting_on_you', pr: PR, reviewFailed: why })] })[0].link, { terminal: dev.terminal }, 'Get a review is on its Dev\'s session');
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'in_review', pr: PR, reviewFailed: why, reviewRuns: true })] }), [], 'a review of it runs now');
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'in_review', pr: PR, prOpen: false, reviewFailed: why })] }), [], 'not once it merged or closed');
});

// On 2026-11-19 Autopilot was off, and Needs you said Waiting for the review for #113 to #115 for hours,
// though each review was posted with its verdict at 03:28 to 03:34 UTC. The line kept the reason of an old
// stall hand-over. A review posted after the hand-over now gives the line its next step.
const STALL = 'Nothing moved it for 30 minutes (Waiting for the review.).';
const posted = (o?) => Object.assign({ kind: 'fix', commit: '0fdd14b24cbd4e868a18fba5b3433b821399a5c7', url: PR + '#issuecomment-9', current: true }, o);

test('a posted fix verdict after the hand-over, with its Dev stopped: bring the Dev back to fix it', () => {
  const [item, ...rest] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted() })] });
  assert.deepStrictEqual(rest, []);
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.line, 'Bring back the worker on T-5 to fix PR #12: the review of 0fdd14b says fix, and its session has ended. ' + PR + '#issuecomment-9');
  assert.deepStrictEqual(item.link, { ticket: 'T-5' });
  assert.doesNotMatch(item.line, /Waiting for the review/);
  const [pushed] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted({ current: false }) })] });
  assert.strictEqual(pushed.line, 'Get a review of PR #12 (T-5): the review of 0fdd14b says fix, but newer commits came after it.', 'the Dev pushed after the review, so a new review comes first');
});

test('a posted fix verdict after the hand-over, with its Dev running: move the card, the Dev fixes it', () => {
  const dev = seat({ task: 'k1' });
  const [item] = listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted() })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.line, 'Move T-5 out of Waiting on you: the review of 0fdd14b on PR #12 says fix, and its Dev Ada is running to fix it. ' + PR + '#issuecomment-9');
  assert.deepStrictEqual(item.link, { ticket: 'T-5' });
});

test('a posted merge verdict after the hand-over: merge the PR, unless newer commits need a review', () => {
  const [item] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted({ kind: 'merge' }) })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.line, 'Merge PR #12 (T-5), or move its card: the review of 0fdd14b says merge. ' + PR + '#issuecomment-9');
  assert.deepStrictEqual(item.link, { url: PR });
  const [old] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted({ kind: 'merge', current: false }) })] });
  assert.strictEqual(old.line, 'Get a review of PR #12 (T-5): the review of 0fdd14b says merge, but newer commits came after it.');
  assert.deepStrictEqual(old.link, { url: PR });
});

test('a handed-over verdict line is left out while a review of the newer commit runs', () => {
  for (const current of [true, false]) {
    for (const kind of ['merge', 'fix']) {
      assert.deepStrictEqual(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewRuns: true, reviewedSince: posted({ kind, current }) })] }), [], kind + ' ' + current);
    }
  }
});

test('a merge verdict does not say merge while the pipeline runs or fails', () => {
  const [item] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, pipelineWaits: true, reviewedSince: posted({ kind: 'merge' }) })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.strictEqual(item.line, 'Wait for the pipeline of PR #12 (T-5): the review of 0fdd14b says merge, but its pipeline is running or failing. ' + PR + '#issuecomment-9');
  assert.deepStrictEqual(item.link, { url: PR });
});

test('a merge verdict does not say merge while the PR\'s latest commit is not known', () => {
  const [item] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: posted({ kind: 'merge', current: null }) })] });
  assert.doesNotMatch(item.line, /^Merge/);
  assert.strictEqual(item.line, 'Get a review of PR #12 (T-5): the review of 0fdd14b says merge, but the relay does not know the PR\'s latest commit yet.');
});

test('with no review after the hand-over, the line keeps Autopilot\'s reason', () => {
  const [item] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, reviewedSince: null })] });
  assert.strictEqual(item.line, 'Decide on PR #12 (T-5): ' + STALL);
});

test('a task in Waiting on you: look at it, with the note that put it there', () => {
  const [item] = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, note: 'Its pipeline failed twice.' })] });
  assert.strictEqual(item.kind, 'waiting');
  assert.strictEqual(item.line, 'Look at T-5: its task is in Waiting on you. Its pipeline failed twice.');
  assert.deepStrictEqual(item.link, { url: PR });
  assert.strictEqual(listOf({ tasks: [task({ state: 'waiting_on_you' })] })[0].line, 'Look at T-5: its task is in Waiting on you.');
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, reviewRuns: true })] }), [], 'a review of it runs, so the next move is not yours yet');
  const dev = seat({ task: 'k1', live: 'working' });
  assert.deepStrictEqual(listOf({ seats: [dev], tasks: [task({ owner: dev.terminal, state: 'waiting_on_you' })] }), [], 'its Dev is at work again');
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, pipelineWaits: true })] }), [], 'its pipeline runs or fails, so the next move is not yours yet');
  assert.strictEqual(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, pipelineWaits: true, handedOver: 'It changes CLAUDE.md.' })] })[0].kind, 'handed-over', 'Autopilot handed it over all the same');
});

test('a PR only the person may merge: merge it', () => {
  const [item] = listOf({ tasks: [task({ state: 'in_review', pr: PR, prOpen: true, onlyYouMerge: 'It changes CLAUDE.md, which only you merge.' })] });
  assert.strictEqual(item.kind, 'merge');
  assert.strictEqual(item.line, 'Merge PR #12 (T-5) yourself: It changes CLAUDE.md, which only you merge.');
  assert.deepStrictEqual(item.link, { url: PR });
  assert.deepStrictEqual(listOf({ tasks: [task({ state: 'in_review', pr: PR, prOpen: false, onlyYouMerge: 'x' })] }), [], 'not once it merged or closed');
});

test('no item twice for the same cause', () => {
  const dev = seat({ task: 'k1', live: 'waiting', message: 'Claude needs your permission to use Bash' });
  const parked = task({ owner: dev.terminal, state: 'waiting_on_you', pr: PR, handedOver: 'Its Dev Ada waits on you for 20 minutes.' });
  assert.deepStrictEqual(kinds(listOf({ seats: [dev], tasks: [parked] })), ['permission'], 'answering the Dev is the one move');
  const both = task({ state: 'waiting_on_you', pr: PR, handedOver: 'CI failed.', onlyYouMerge: 'It changes CLAUDE.md.', note: 'Autopilot: CI failed.' });
  assert.deepStrictEqual(kinds(listOf({ tasks: [both] })), ['handed-over'], 'one item for one task');
  const twice = listOf({ seats: [seat({ live: 'waiting', message: 'Claude needs your permission to use Bash', screen: 'menu' })] });
  assert.deepStrictEqual(kinds(twice), ['permission'], 'one item for one session');
  const two = listOf({ seats: [seat(), seat({ terminal: 'bbbbbbbbbbbb', who: 'Bo', live: 'waiting', message: 'Claude needs your permission to use Bash' })], tasks: [task({ id: 'k2', ticket: 'T-6', state: 'waiting_on_you' })] });
  assert.deepStrictEqual(kinds(two), ['permission', 'waiting'], 'different causes each have their item');
});

test('the most urgent kind comes first, and every kind has a rule', () => {
  const dev = seat({ task: 'k1' }), asker = seat({ terminal: 'bbbbbbbbbbbb', who: 'Bo', live: 'waiting', message: 'Claude needs your permission to use Bash' });
  const items = listOf({ seats: [dev, asker], tasks: [task({ owner: dev.terminal }), task({ id: 'k2', ticket: 'T-6', state: 'in_review', pr: PR, prOpen: true, onlyYouMerge: 'only you' })] });
  assert.deepStrictEqual(kinds(items), ['permission', 'merge', 'prompt']);
  assert.deepStrictEqual(KINDS, ['relay', 'sign-in', 'github-limit', 'permission', 'one-way-door', 'question', 'denied', 'desks', 'main-fix', 'main', 'relay-behind', 'folder-off', 'image-old', 'oom', 'claude', 'bench', 'skills', 'ticket-write', 'ticket-key', 'ticket-changed', 'merged', 'closed', 'merge', 'lead-stuck', 'manager-note', 'rollback-signal', 'spend-cap', 'incident', 'pause-review', 'worker-broken', 'came-back', 'proposal-late', 'quiet-room', 'nothing-to-start', 'store-queue', 'backup-tool', 'store-backup', 'ticket-store', 'ticket-mirror', 'push-channel', 'start-check', 'no-pr-hold', 'epic', 'autopilot-off', 'review-stuck', 'undone', 'seen-twice', 'shadow-bar', 'monitor', 'goal', 'goal-met', 'workflow-push', 'setup-merged', 'setup', 'push-refused', 'handed-over', 'review', 'waiting', 'wake', 'parts-held', 'triage-full', 'triage', 'ready-full', 'stuck', 'stuck-job', 'old-checkout', 'wip-snapshot', 'undelivered', 'copies', 'prompt', 'gone']);
});

test('an epic item shows with its line, and one with no line is left out', () => {
  const items = listOf({ epics: [{ id: 'epic-landing E1', kind: 'epic', line: 'Review the landing PR.' }, { id: 'epic-red E1', kind: 'epic' }] });
  assert.deepStrictEqual(kinds(items), ['epic']);
  assert.strictEqual(items[0].line, 'Review the landing PR.');
});

// T-374: reviews waited for a desk, and every desk was held by a session the relay may not stop.
test('reviews wait for a desk and the relay may stop no session: one line names the wait, after the questions', () => {
  const desks = { prs: [PR, 'https://github.com/o/r/pull/9'], taken: 9 };
  const asker = seat({ live: 'waiting', message: 'Go on?' });
  const items = listOf({ seats: [asker], tasks: [task({ id: 'k2', ticket: 'T-6', state: 'in_review', pr: PR, prOpen: true, onlyYouMerge: 'only you' })], desks });
  assert.deepStrictEqual(kinds(items), ['question', 'desks', 'merge']);
  const item = items[1];
  assert.strictEqual(item.line, 'Stop a session to free a desk: the reviews of PR #12 and #9 wait for one. All 9 desks are taken, and the relay may stop none of them. ' +
    'It stops only a reviewer whose review is posted, or an idle Dev whose PR merged, whose task is Done, or whose PR waits on a review.');
  assert.deepStrictEqual([item.who, item.terminal, item.task, item.pr, item.link], ['the relay', null, null, PR, {}]);
  assert.match(listOf({ desks: { prs: [PR], taken: 9 } })[0].line, /^Stop a session to free a desk: the review of PR #12 waits for one\. /);
  assert.deepStrictEqual(listOf({ desks: { prs: [], taken: 9 } }), [], 'no review waits');
});

test('another relay on the room\'s state folder: stop it, with its Stop button, before anything else', () => {
  const asker = seat({ live: 'waiting', message: 'Claude needs your permission to use Bash' });
  const relays = [{ pid: 48435, file: '~/repo/Building58/relay/server.ts', port: 8787, started: '2026-11-12T14:16:24.000Z', paused: true, worker: false }];
  const items = listOf({ seats: [asker], relays });
  assert.deepStrictEqual(kinds(items), ['relay', 'permission']);
  assert.deepStrictEqual(items[0], { kind: 'relay', who: 'relay 48435', terminal: null, task: null, ticket: null, pr: null,
    line: 'Stop the other relay, pid 48435: it runs ~/repo/Building58/relay/server.ts on port 8787 since 2026-11-12 14:16 UTC. It uses this room\'s state folder, so it can erase what this relay saves. It is paused, and can wake up later.',
    link: { stop: 48435 } });
  const bare = listOf({ relays: [{ pid: 7, file: null, port: 8790, started: null, paused: false, worker: false }] })[0];
  assert.strictEqual(bare.line, 'Stop the other relay, pid 7: on port 8790. It uses this room\'s state folder, so it can erase what this relay saves. It has no relay process left to answer, only its supervisor.');
  assert.strictEqual(listOf({ relays: [{ pid: 'x\n1' }, { pid: 0 }, null] }).length, 0, 'only a real pid gets a line');
  assert.strictEqual(listOf({ relays: [{ pid: 9, file: 'a\nb', port: 1, worker: true }] })[0].line, 'Stop the other relay, pid 9: it runs a b on port 1. It uses this room\'s state folder, so it can erase what this relay saves.', 'a path is cleaned to one line');
});

test('text from a session is cleaned to one line', () => {
  const [item] = listOf({ seats: [seat({ who: 'A\nda', live: 'waiting', message: 'Claude needs your permission\n\u0007to use Bash' })] });
  assert.strictEqual(item.who, 'A da');
  assert.strictEqual(item.line, 'Approve or deny the request from A da: Claude needs your permission to use Bash');
});

test('a GitHub write that failed: one line for the issue, with GitHub\'s message and the next try, after the desks', () => {
  const writes = [{ id: '68', what: 'close issue #68', message: 'Resource not accessible\nby integration.', tries: 3, inMs: 239000 }];
  const items = listOf({ seats: [], tasks: [task({ id: 'k2', ticket: 'T-6', state: 'in_review', pr: PR, prOpen: true, onlyYouMerge: 'only you' })], desks: { prs: [PR], taken: 9 }, writes });
  assert.deepStrictEqual(kinds(items), ['desks', 'ticket-write', 'merge']);
  assert.deepStrictEqual(items[1], { kind: 'ticket-write', who: 'the relay', terminal: null, task: null, ticket: '68', pr: null,
    line: 'Fix what stops a GitHub write: the relay could not close issue #68. GitHub says: Resource not accessible by integration. It tries again in 4 minutes.',
    link: { ticket: '68' } });
  assert.strictEqual(writeLine({ what: 'move issue #3', message: 'Bad', inMs: 900 }), 'Fix what stops a GitHub write: the relay could not move issue #3. GitHub says: Bad. It tries again in 1 second.');
  assert.match(writeLine({ what: 'update issue #3', message: 'x', inMs: -5 }), /GitHub says: x\. Its wait is over, so the next write to it tries again\.$/, 'a wait that is over says so');
  assert.deepStrictEqual(listOf({ writes: [null, { id: 'x\n1' }] }), [], 'only a write with an issue gets a line');
});

test('a PR merged on GitHub gives a Done line, and one closed with no merge gives a line with no Done', () => {
  const [m] = listOf({ seats: [], tasks: [task({ state: 'in_review', pr: PR, prOpen: false, prMerged: true, handedOver: 'x' })] });
  assert.strictEqual(m.kind, 'merged');
  assert.strictEqual(m.line, 'PR #12 (T-5) merged on GitHub. Move its task to Done.');
  assert.deepStrictEqual(m.link, { url: PR, done: 'k1' });
  const [c] = listOf({ seats: [], tasks: [task({ state: 'waiting_on_you', pr: PR, prOpen: false, prClosed: true })] });
  assert.strictEqual(c.kind, 'closed');
  assert.deepStrictEqual(c.link, { url: PR });
  assert.deepStrictEqual(listOf({ seats: [], tasks: [task({ state: 'done', pr: PR, prMerged: true })] }), [], 'a Done task gives none');
});

test('notes signed with another key give one line that names the fix', () => {
  const unread = { count: 2, ids: ['4', '9'], line: '2 tickets have notes signed with another key: approvals and order are not read. Give this room the key.' };
  const items = listOf({ seats: [], tasks: [], unread });
  assert.deepStrictEqual(items, [{ kind: 'ticket-key', who: 'the relay', terminal: null, task: null, ticket: null, pr: null, line: unread.line, link: {} }]);
  assert.deepStrictEqual(listOf({ unread: { count: 0, ids: [], line: null } }), []);
});

test('a push the push hold refused: look at the PR, with a Fix it that lifts the hold, ahead of the hand-over', () => {
  const refused = task({ state: 'waiting_on_you', pr: PR, prOpen: true, handedOver: 'Its Dev was asked twice to merge main.', pushRefused: { why: 'commit 1234567 changes a.txt, which the merge did not change.' } });
  const [item, ...rest] = listOf({ seats: [], tasks: [refused] });
  assert.deepStrictEqual(rest, [], 'one line for the task, not also the hand-over');
  assert.strictEqual(item.kind, 'push-refused');
  assert.deepStrictEqual(item.link, { url: PR, fix: 'k1' });
  assert.match(item.line, /^Look at PR #12 \(T-5\): the push hold refused its Dev's push\. commit 1234567 changes a\.txt, which the merge did not change\. Press Fix it to lift the hold/);
  const shown = listOf({ seats: [], tasks: [Object.assign({}, refused, { pushRefused: { why: 'x.', commits: ['0e84d8c'], stat: '1 file changed, 2 insertions(+)' } })] })[0];
  assert.match(shown.line, /Waiting to push: 0e84d8c \(1 file changed, 2 insertions\(\+\)\)\. Press Fix it/);
  assert.deepStrictEqual(listOf({ seats: [], tasks: [Object.assign({}, refused, { prOpen: false })] }).filter((i) => i.kind === 'push-refused'), [], 'a closed PR has no push to fix');
  assert.deepStrictEqual(listOf({ seats: [], tasks: [Object.assign({}, refused, { pushRefused: null, handedOver: null, state: 'in_review' })] }), []);
});

test('a PR handed over because no review can start offers Get a review', () => {
  const why = 'The last review asks for fixes, but out of automatic reviews: start one with Get a review, or merge or close it.';
  const [item] = listOf({ seats: [], tasks: [task({ state: 'waiting_on_you', pr: PR, prOpen: true, repo: '/work/repo', handedOver: why, outOfReviews: true })] });
  assert.strictEqual(item.kind, 'handed-over');
  assert.deepStrictEqual(item.link, { url: PR, review: { pr: PR, from: '/work/repo' } });
});

test('a held change to the relay\'s own code asks the person at once, with the files (relay/setup-files.ts)', () => {
  const items = listOf({ behind: { running: '4996344abcdef', held: ['package.json', 'docker/start.sh'], to: '1234567890abcdef', date: 'an earlier commit', merges: 0 } }).filter((i) => i.kind === 'relay-behind');
  assert.deepStrictEqual(items.map((i) => i.line), ['Main at 1234567 changes the room\'s setup (package.json, docker/start.sh), which the relay does not pull by itself. Read those merges, then press Update in the room bar.']);
});

test('a relay behind main says what it runs and how far behind, and a relay that is not behind says nothing', () => {
  const line = (behind) => listOf({ behind }).filter((i) => i.kind === 'relay-behind').map((i) => i.line);
  assert.deepStrictEqual(line({ running: '4996344abcdef', date: '2026-11-29 19:12 UTC', merges: 7 }), ['The relay runs 4996344 from 2026-11-29 19:12 UTC, 7 merges behind main. Press Update in the room bar.']);
  assert.match(line({ running: '4996344abcdef', date: '2026-11-29 19:12 UTC', merges: 1 })[0], /, 1 merge behind main\./);
  assert.match(line({ running: '4996344abcdef', date: 'an earlier commit', merges: 0 })[0], /, behind main\./);
  assert.deepStrictEqual(line(null), []);
});

test('a change failure gives one incident line, with the id it keeps when dismissed', () => {
  const items = listOf({ incidents: [{ id: 'incident|rollback abc', line: 'The relay rolled back: abc1234 failed its health check. A review of how it got through is under way.' }, { id: '', line: 'no id' }] });
  assert.deepStrictEqual(kinds(items), ['incident']);
  assert.deepStrictEqual([items[0].who, items[0].id, items[0].link], ['the relay', 'incident|rollback abc', {}]);
});

test('tickets in Triage: one line, naming the ticket when one waits, a count when several do, linked to the Board', () => {
  const one = listOf({ triage: [{ id: 'T-1', title: 'First' }] });
  assert.deepStrictEqual(kinds(one), ['triage']);
  assert.strictEqual(one[0].line, 'Approve T-1, or ask the PM to change it.');
  assert.deepStrictEqual(one[0].link, { ticket: 'T-1' });
  const many = listOf({ triage: [{ id: 'T-1', title: 'A' }, { id: 'T-2', title: 'B' }, { id: 'T-3', title: 'C' }] });
  assert.deepStrictEqual(kinds(many), ['triage'], 'one line, not one for each');
  assert.strictEqual(many[0].line, 'Approve the 3 tickets in Triage, or ask the PM to change them. The first is T-1.');
  assert.deepStrictEqual(listOf({ triage: [] }), [], 'none in Triage, no line');
  assert.deepStrictEqual(kinds(listOf({ triage: [{ id: 'T-1' }], changed: [{ id: 'T-1', fields: ['body'] }] })), ['ticket-changed'], 'a ticket changed on GitHub has its own line');
});

test('Triage with 20 or more tickets: one line with the count in place of the triage line, gone at 19', () => {
  const tickets = (n) => Array.from({ length: n }, (_, i) => ({ id: 'T-' + (i + 1), title: 'Ticket ' + (i + 1) }));
  const full = listOf({ triage: tickets(20) });
  assert.deepStrictEqual(kinds(full), ['triage-full']);
  assert.strictEqual(full[0].line, 'Triage has 20 tickets waiting for you. Approve them, or ask the PM to change them. The first is T-1.');
  assert.deepStrictEqual(full[0].link, { ticket: 'T-1' });
  assert.deepStrictEqual(kinds(listOf({ triage: tickets(19) })), ['triage'], 'at 19 the warning clears and the plain line stays');
  assert.deepStrictEqual(kinds(listOf({ triage: tickets(100) })), ['triage-full']);
});

test('Ready with more than 100 tickets: one line with the days of work from 7 days of merges, gone at 100', () => {
  const at = (iso) => ({ id: iso, state: 'done', pr: PR, history: [{ type: 'merged', pr: PR, at: iso }] });
  const history = [...Array.from({ length: 14 }, (_, i) => at('2026-12-1' + (i % 7) + 'T0' + (i % 2) + ':00:00Z')), at('2026-12-01T00:00:00Z'), { id: 'open', state: 'building', history: [] }];
  const merges = mergesSince(history, Date.parse('2026-12-10T00:00:00Z'));
  assert.strictEqual(merges, 14, 'made-up history: 14 merges in the 7 days, one older, one not merged');
  const over = listOf({ ready: { count: 114, merges } });
  assert.deepStrictEqual(kinds(over), ['ready-full']);
  assert.strictEqual(over[0].line, 'Ready has 114 approved tickets, about 57 days of work at this week\'s pace.');
  assert.deepStrictEqual(over[0].link, { column: 'ready' });
  assert.deepStrictEqual(kinds(listOf({ ready: { count: 101, merges: 7 } })), ['ready-full']);
  assert.deepStrictEqual(listOf({ ready: { count: 100, merges: 7 } }), [], 'at 100 it clears');
  assert.deepStrictEqual(listOf({ ready: { count: 3, merges: 7 } }), []);
  assert.strictEqual(listOf({ ready: { count: 150, merges: 1 } })[0].line, 'Ready has 150 approved tickets, about 1050 days of work at this week\'s pace.');
  assert.strictEqual(listOf({ ready: { count: 101, merges: 700 } })[0].line, 'Ready has 101 approved tickets, about 1 day of work at this week\'s pace.');
  assert.match(listOf({ ready: { count: 120, merges: 0 } })[0].line, /^Ready has 120 approved tickets, and nothing merged in the last 7 days\.$/);
});

test('setup: a failed or timed out setup is one item that names the cause, and the idle Dev gets no prompt', () => {
  const dev = { terminal: 't1', who: 'Dev one', role: 'Dev', live: 'idle', spoke: false, fresh: false, task: 'abc123' };
  const task = (extra) => ({ id: 'abc123', ticket: '77', title: 'x', state: 'building', pr: null, owner: 't1', ...extra });
  const failed = listOf({ seats: [dev], tasks: [task({ setupFailed: { timedOut: false, output: 'npm exploded\nSetup ended with code 3.' } })] });
  assert.strictEqual(failed.length, 1);
  assert.strictEqual(failed[0].kind, 'setup');
  assert.match(failed[0].line, /Look at the setup of 77: it failed, so its Dev has no brief yet\./);
  assert.match(failed[0].line, /npm exploded\nSetup ended with code 3\./);
  assert.deepStrictEqual(failed[0].link, { ticket: '77' });
  assert.match(listOf({ seats: [], tasks: [task({ owner: null, setupFailed: { timedOut: true, output: '' } })] })[0].line, /it ran too long and was ended/);
  assert.deepStrictEqual(listOf({ seats: [dev], tasks: [task({ setupRunning: true })] }), [], 'while setup runs the idle Dev is by design');
  assert.strictEqual(listOf({ seats: [dev], tasks: [task({})] })[0].kind, 'prompt', 'without it the idle Dev gets the prompt item');
});

test('the kinds that are high are set in code (relay/needs-alert.ts pushes them), and each other kind is normal or low', () => {
  assert.deepStrictEqual(SEVERITY.high, ['autopilot-off', 'relay', 'main-fix', 'main', 'oom', 'one-way-door', 'ticket-mirror', 'backup-tool', 'quiet-room', 'folder-off']);
  for (const k of SEVERITY.high) assert.strictEqual(severityOf(k), 'high');
  for (const k of SEVERITY.low) assert.strictEqual(severityOf(k), 'low');
  for (const k of [...SEVERITY.high, ...SEVERITY.low]) assert.ok(KINDS.includes(k), k + ' is not a Needs you kind');
  assert.strictEqual(severityOf('permission'), 'normal');
  assert.strictEqual(severityOf('sign-in'), 'normal', 'the sign-in pause already pushes once (relay/pause.ts)');
  assert.strictEqual(severityOf('nothing'), 'normal');
});

const MIN = 60000, NOW = 1e9;
const lead = (o?) => Object.assign({ waitMs: 30 * MIN, now: NOW, tried: {} }, o);
const stopped = (minutes, extra?) => ({ seats: [seat({ task: 'k1', spoke: true, since: NOW - minutes * MIN })], tasks: [task({ owner: 'aaaaaaaaaaaa' })], ...extra });

test('with the Lead first, a Dev that stopped with no PR stays off the list until the wait is over, then says what the Lead tried', () => {
  assert.deepStrictEqual(listOf(stopped(29, { lead: lead() })), [], 'under the wait: the Lead has it');
  assert.deepStrictEqual(kinds(listOf(stopped(29))), ['prompt'], 'switch off: at once');
  const [late] = listOf(stopped(31, { lead: lead({ tried: { 'T-5': 'Prompted the Dev twice' } }) }));
  assert.strictEqual(late.kind, 'prompt');
  assert.strictEqual(late.line, 'Prompt Ada: it stopped on T-5 with no PR. The Lead has had it for 31 minutes and tried: Prompted the Dev twice.');
  assert.match(listOf(stopped(31, { lead: lead() }))[0].line, /The Lead has had it for 31 minutes and has not said what it tried\.$/);
  assert.strictEqual(listOf(stopped(30, { lead: lead() })).length, 1, 'exactly at the wait');
  assert.deepStrictEqual(listOf(stopped(29, { lead: lead({ waitMs: 10 * MIN }) })).length, 1, 'the setting sets the wait');
});

test('with the Lead first, a waiting task with an idle Dev waits the same way, and one with no Dev does not', () => {
  const waiting = (minutes) => ({ seats: [seat({ task: 'k1', since: NOW - minutes * MIN })], tasks: [task({ state: 'waiting_on_you', owner: 'aaaaaaaaaaaa', note: 'Check it' })], lead: lead({ tried: { 'T-5': 'Moved nothing.' } }) });
  assert.deepStrictEqual(listOf(waiting(5)), []);
  const [late] = listOf(waiting(45));
  assert.strictEqual(late.kind, 'waiting');
  assert.match(late.line, /Check it The Lead has had it for 45 minutes and tried: Moved nothing\.$/);
  const noDev = listOf({ seats: [], tasks: [task({ state: 'waiting_on_you', note: 'Check it' })], lead: lead() });
  assert.deepStrictEqual(kinds(noDev), ['waiting'], 'no Dev: nothing for the Lead to prompt, so no wait');
});

test('the wait holds back neither a person-only item nor a Dev that is not idle', () => {
  const asking = { seats: [seat({ task: 'k1', live: 'waiting', message: 'a question', since: NOW - MIN })], tasks: [task({ owner: 'aaaaaaaaaaaa' })], lead: lead() };
  assert.deepStrictEqual(kinds(listOf(asking)), ['question']);
  const merge = { seats: [], tasks: [task({ pr: PR, prOpen: true, onlyYouMerge: 'the rule file' })], lead: lead() };
  assert.deepStrictEqual(kinds(listOf(merge)), ['merge']);
  const pm = { seats: [seat({ role: 'PM', pmIdle: true, since: NOW - MIN })], tasks: [], lead: lead() };
  assert.deepStrictEqual(kinds(listOf(pm)), ['prompt'], 'the PM line is the person\'s');
  assert.deepStrictEqual(kinds(listOf(stopped(1, { seats: [seat({ task: 'k1', spoke: true, since: null })], lead: lead() }))), ['prompt'], 'an unknown start shows the line');
});

test('each kind says why only the person can do it', () => {
  for (const k of [...KINDS, 'flake']) assert.ok(WHY[k], k + ' has a why');
  assert.match(WHY.permission, /^Only you/);
});

test('what the Lead tried is found under the ticket, the PR link, #N or PR #N', () => {
  const withPr = (tried) => listOf({ ...stopped(40), seats: [seat({ task: 'k1', since: NOW - 40 * MIN, role: 'Dev', spoke: true })], tasks: [task({ owner: 'aaaaaaaaaaaa', state: 'waiting_on_you', pr: PR, prOpen: true })], lead: lead({ tried }) });
  for (const key of ['T-5', PR, '#12', 'PR #12']) assert.match(withPr({ [key]: 'Reran the job' })[0].line, /tried: Reran the job\.$/, key);
  assert.match(withPr({ 'T-6': 'Other' })[0].line, /has not said what it tried\.$/);
});

test('the quiet-room items show as their own kinds, and an empty or unnamed one shows nothing', () => {
  const items = listOf({ seats: [], tasks: [], quietRoom: [{ id: 'quiet-room|1', kind: 'quiet-room', line: 'The room is quiet.' }, { id: 'nothing-to-start', kind: 'nothing-to-start', line: 'Autopilot has nothing it may start.' }, { id: 'x' }, { line: 'no id' }] });
  assert.deepStrictEqual(items.map((i) => i.kind), ['quiet-room', 'nothing-to-start']);
  assert.strictEqual(items[0].line, 'The room is quiet.');
  assert.strictEqual(items[0].who, 'the relay');
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], quietRoom: [] }), []);
});

test('a stalled task whose PR a waiting proposal names says which proposal it waits on', () => {
  const asked = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, waitingProposals: ['P7'] })] })[0];
  assert.strictEqual(asked.kind, 'handed-over');
  assert.match(asked.line, /It waits on proposal P7, which the PM has not decided\.$/);
  const plain = listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL, waitingProposals: [] })] })[0];
  assert.strictEqual(plain.line, 'Decide on PR #12 (T-5): ' + STALL, 'no proposal names the PR, so the item is unchanged');
  assert.strictEqual(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, handedOver: STALL })] })[0].line, plain.line);
  assert.match(listOf({ tasks: [task({ state: 'waiting_on_you', pr: PR, waitingProposals: ['P7', 'P9'] })] })[0].line, /^Look at T-5: .* It waits on proposals P7, P9, which/);
});

test('redIdle gives one handed-over item that names the PR, and an item with no id or line is left out', () => {
  const pr = 'https://github.com/acme/widgets/pull/7';
  const items = listOf({ seats: [], tasks: [], redIdle: [{ id: 'red-idle|' + pr + '|abc', pr, line: 'The pipeline of PR #7 is red and its Dev has been idle for 30 minutes.' }, { id: 'x' }, { line: 'no id' }] });
  assert.strictEqual(items.length, 1);
  assert.deepStrictEqual([items[0].kind, items[0].pr, items[0].link], ['handed-over', pr, { url: pr }]);
  assert.ok(items[0].line.includes('PR #7'));
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], redIdle: [] }), []);
});

test('a held old checkout is one old-checkout item, and a line with no id is not', () => {
  const items = listOf({ oldCheckouts: [{ id: 'old-checkout|t1', task: 't1', line: 'It has 2 unpushed commits.' }, { task: 't2', line: 'no id' }, null] });
  const mine = items.filter((i) => i.kind === 'old-checkout');
  assert.strictEqual(mine.length, 1);
  assert.strictEqual(mine[0].id, 'old-checkout|t1');
  assert.ok(WHY['old-checkout']);
});

test('a wip-snapshot fault is one Needs you item, and an unknown kind in the same list is refused', () => {
  const items = listOf({ storeHealth: [{ id: 'wip-snapshot', kind: 'wip-snapshot', line: 'No snapshot worked.' }, { id: 'x', kind: 'nonsense', line: 'no' }] });
  assert.deepStrictEqual(items.map((i) => i.kind), ['wip-snapshot']);
});

test('a folder off main says the command to run, and a folder on main says nothing', () => {
  const line = (off) => listOf({ off }).filter((i) => i.kind === 'folder-off').map((i) => i.line);
  assert.deepStrictEqual(line({ dir: '/room', branch: '' }), ['The relay\'s folder /room is not on a branch, so Update refuses it. Run: git -C /room checkout main']);
  assert.deepStrictEqual(line({ dir: '/room', branch: 'other' }), ['The relay\'s folder /room is on other, so Update refuses it. Run: git -C /room checkout main']);
  assert.deepStrictEqual(line(null), []);
});

test('a wake item names its ticket, links to it, and one with no ticket or line is left out', () => {
  const good = { id: 'wake|T-1|ticket|T-9', ticket: 'T-1', line: 'Look at T-1: ticket T-9 closed.' };
  const items = listOf({ seats: [], tasks: [], lead: lead(), wake: [good, { id: 'wake|x', ticket: 'bad id!', line: 'x' }, { id: 'wake|y', ticket: 'T-2', line: '' }] }).filter((i) => i.kind === 'wake');
  assert.deepStrictEqual(items.map((i) => [i.id, i.ticket, i.link]), [['wake|T-1|ticket|T-9', 'T-1', { ticket: 'T-1' }]]);
});

test('the monitor item: one normal item of kind monitor for each line the monitor gives, and none for a line with no words or no id', () => {
  const out = listOf({ monitor: [{ id: 'monitor 1', line: 'The monitor turned itself off. 1 were kept (25%).' }, { id: 'monitor 2', line: '' }, { line: 'No id.' }] } as any);
  const items = out.filter((i) => i.kind === 'monitor');
  assert.deepStrictEqual(items.map((i) => [i.id, i.line]), [['monitor 1', 'The monitor turned itself off. 1 were kept (25%).']]);
  assert.strictEqual(severityOf('monitor'), 'normal');
  assert.ok(WHY.monitor);
});
