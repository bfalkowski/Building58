#!/usr/bin/env bun
// Stands in for gh. FAKE_GH_DIR holds calls.log, which it appends each call to, and answers.json:
//   { "fail": "message" }                  every call fails with that message
//   { "failApi": { "repos/o/r/issues/7/comments": "message" } }  `gh api` on that path fails with that message
//   { "prs": { "<branch or PR link>": {...} } }  what `gh pr view` prints. Anything else has no PR.
//                                          `gh pr view` and `gh pr list` refuse a --json field real gh 2.107 does not know, as real gh does.
//                                          `gh api graphql` asking for lastEditedAt prints "lastEditedAt" from that PR's answer.
//   { "api": { "repos/o/r/issues/7/comments": [...] } }  what `gh api --slurp` prints, as one page. Anything else is empty.
//                                          An item there with no user is the room's own: it gets the user in "self".
//   { "self": "login" }                   what `gh config get -h github.com user` prints, the room's own login (office-bot).
//                                          "self": "" makes that call fail, as gh does when no one is signed in.
//                                          Without --slurp, such as `gh api user`, it prints the value as it is.
//                                          `gh api graphql` with no answer says the PR is not in a merge queue and the repo has no open PRs.
//   { "gateApi": { "repos/o/r/pulls/7/reviews": "/a/file" } }  `gh api` on that path waits until the file exists,
//                                          then answers from answers.json as it was when the call began (it gives up and answers if the file's folder is gone),
//                                          and writes the file's name + '.done' as it answers
//   { "threads": [{ "isResolved": false, "isOutdated": false, "comments": { "nodes": [{ "databaseId": 77 }] } }] }  what the
//                                          review threads query of `gh api graphql` answers (one page). Without it that query answers with no threads key.
//   { "runs": [...] }                     what `gh run list` prints. Without it, `gh run list` prints [].
//   { "merged": [...] }                 what `gh pr list --state merged` prints. Without it, [].
//   { "lists": { "<branch>": [...] } }  what `gh pr list --head <branch>` prints. Anything else is [].
//   { "gatePrView": "/a/file" }           `gh pr view` waits until the file exists (it gives up and answers if the file's folder is gone),
//                                          and writes the file's name + '.held' when it starts to wait, so a test knows a look is held and does not count calls
//   { "failPrView": "message" }         `gh pr view` fails with that message, after any gate. A call that began before it was written still answers.
//   { "gatePrViewOf": { "<PR link>": "/a/file" } }  the same, for `gh pr view` of that PR only
//   { "pages": { "repos/o/r/issues/7/comments": [[...], [...]] } }  with -i, one page each, with an Etag and a Link rel=next; If-None-Match of the Etag gets 304 (exit 1 with "exit304": true).
//                                          Each `gh api -i` call appends its path, page and If-None-Match to etags.log.
//   { "rateHeaders": { "limit": 5000, "remaining": 4, "reset": 1700000000000 } }  adds X-RateLimit-* headers to each -i page (reset in milliseconds).
// `gh api <route> -X PUT ...` appends its arguments to put.log, before it answers as any other `gh api` (failApi works on it).
// `gh pr comment <link> --body-file -` appends its link and body to posted.log, and prints a comment link.
//   { "logs": { "<run id>": "text" } }  what `gh run view <id> --log-failed` prints. Anything else is empty.
//   { "jobs": { "<run id>": "text" } }  what `gh run view <id> --json jobs` prints. Anything else is empty.
// `gh run rerun <id> ...` appends its arguments to rerun.log, or fails with answers.failRerun[<id>].
// `gh pr create ... --body-file -` appends its arguments and its body to created.log, one entry between lines of ---, and prints the link
// https://github.com/acme/widgets/pull/<100 + the entries so far>, or fails with answers.failCreate.
// `gh pr merge <link> --merge` appends `<link> --merge` to merged.log. With "gateMerge": "/a/file" it then waits until the file exists
// (it gives up if the file's folder is gone), so a test can hold several merges at once.
// `gh pr edit <link> ...` appends its arguments to edited.log, and adds or removes the label on that PR in answers.json. With "labels": [...] in answers.json, adding a
// label not in the list fails as gh does, and `gh label create <name>` adds it to the list, or fails with "failLabel".
import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { execFileSync } from 'child_process';
import { writeAnswers } from './helpers.ts';

const dir = process.env.FAKE_GH_DIR;
fs.appendFileSync(path.join(dir, 'calls.log'), process.argv.slice(2).join(' ') + '\n');
let answers: Record<string, any> = {};
try { answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8')); } catch (e) { /* none yet */ }
if (answers.fail) { console.error(answers.fail); process.exit(1); }
const [verb, sub] = process.argv.slice(2);
const SELF = answers.self === undefined ? 'office-bot' : answers.self;
if (verb === 'config' && sub === 'get') {
  if (!SELF) { console.error('could not find key "user"'); process.exit(1); }
  console.log(SELF);
  process.exit(0);
}
const own = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' && x.id != null && !x.user && SELF ? Object.assign({ user: { login: SELF } }, x) : x)) : v);
if (verb === 'api') {
  const at = process.argv.slice(3).find((a, i, all) => !a.startsWith('-') && all[i - 1] !== '-H').split('?')[0];
  if (process.argv.includes('PUT')) fs.appendFileSync(path.join(dir, 'put.log'), process.argv.slice(3).join(' ') + '\n');
  if ((answers.failApi || {})[at]) { console.error(answers.failApi[at]); process.exit(1); }
  const gate = (answers.gateApi || {})[at];
  while (gate && !fs.existsSync(gate) && fs.existsSync(path.dirname(gate))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  if (gate && fs.existsSync(path.dirname(gate))) fs.writeFileSync(gate + '.done', '');
  if (at === 'graphql' && answers.threads && process.argv.some((a) => a.includes('reviewThreads'))) {
    console.log(JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false }, nodes: answers.threads } } } } }));
    process.exit(0);
  }
  if (at === 'graphql' && process.argv.some((a) => a.includes('lastEditedAt'))) {
    const n = (process.argv.find((a) => a.startsWith('p=')) || '').slice(2), pr = Object.entries<Record<string, any>>(answers.prs || {}).find(([k]) => k.endsWith('/pull/' + n));
    console.log(JSON.stringify({ data: { repository: { pullRequest: { lastEditedAt: pr ? pr[1].lastEditedAt || null : null } } } }));
    process.exit(0);
  }
  const value = (answers.api || {})[at] || (at === 'graphql' ? { data: { repository: { pullRequest: { isInMergeQueue: false }, pullRequests: { nodes: [] } } } } : undefined);
  if (process.argv.includes('-i')) {
    const q = new URLSearchParams(process.argv.slice(3).find((a, i, all) => !a.startsWith('-') && all[i - 1] !== '-H').split('?')[1] || '');
    const all = (answers.pages || {})[at], page = Number(q.get('page')) || 1;
    const body = JSON.stringify(own(all ? all[page - 1] : value) || []);
    const etag = '"' + createHash('md5').update(body).digest('hex') + '"';
    fs.appendFileSync(path.join(dir, 'etags.log'), at + ' page ' + page + ' ' + (process.argv.find((a) => a.startsWith('If-None-Match')) || 'none') + '\n');
    if (process.argv.includes('If-None-Match: ' + etag)) { process.stdout.write('HTTP/2.0 304 Not Modified\nEtag: ' + etag + '\n\n'); process.exit(answers.exit304 ? 1 : 0); }
    process.stdout.write('HTTP/2.0 200 OK\nEtag: ' + etag + '\n' + (answers.rateHeaders ? 'X-RateLimit-Limit: ' + answers.rateHeaders.limit + '\nX-RateLimit-Remaining: ' + answers.rateHeaders.remaining + '\nX-RateLimit-Reset: ' + Math.floor(answers.rateHeaders.reset / 1000) + '\n' : '') + (all && page < all.length ? 'Link: <x?page=' + (page + 1) + '>; rel="next"\n' : '') + '\n' + body);
    process.exit(0);
  }
  console.log(JSON.stringify(process.argv.includes('--slurp') ? [own(value) || []] : value || {}));
  process.exit(0);
}
const PR_FIELDS = 'additions assignees author autoMergeRequest baseRefName baseRefOid body changedFiles closed closedAt closingIssuesReferences comments commits createdAt deletions files fullDatabaseId headRefName headRefOid headRepository headRepositoryOwner id isCrossRepository isDraft labels latestReviews maintainerCanModify mergeCommit mergeStateStatus mergeable mergedAt mergedBy milestone number potentialMergeCommit projectCards projectItems reactionGroups reviewDecision reviewRequests reviews state statusCheckRollup title updatedAt url'.split(' ');
if (verb === 'pr' && (sub === 'view' || sub === 'list') && process.argv.includes('--json')) {
  const unknown = String(process.argv[process.argv.indexOf('--json') + 1] || '').split(',').find((f) => !PR_FIELDS.includes(f));
  if (unknown) { console.error('Unknown JSON field: "' + unknown + '"'); process.exit(1); }
}
if (verb === 'pr' && sub === 'view' && answers.gatePrView) {
  const gate = answers.gatePrView;
  if (fs.existsSync(path.dirname(gate))) fs.writeFileSync(gate + '.held', '');
  while (!fs.existsSync(gate) && fs.existsSync(path.dirname(gate))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
if (verb === 'pr' && sub === 'view' && answers.failPrView) { console.error(answers.failPrView); process.exit(1); }
if (verb === 'pr' && sub === 'view' && (answers.gatePrViewOf || {})[process.argv[4]]) {
  const gate = answers.gatePrViewOf[process.argv[4]];
  while (!fs.existsSync(gate) && fs.existsSync(path.dirname(gate))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}
if (verb === 'run' && sub === 'rerun') {  // appends its arguments to rerun.log
  if ((answers.failRerun || {})[process.argv[4]]) { console.error(answers.failRerun[process.argv[4]]); process.exit(1); }
  fs.appendFileSync(path.join(dir, 'rerun.log'), process.argv.slice(4).join(' ') + '\n');
  process.exit(0);
}
if (verb === 'run' && sub === 'view') {
  process.stdout.write(((process.argv.includes('--json') ? answers.jobs : answers.logs) || {})[process.argv[4]] || '');
  process.exit(0);
}
if (verb === 'run' && sub === 'list') {
  console.log(JSON.stringify(answers.runs || []));
  process.exit(0);
}
if (verb === 'pr' && sub === 'list' && process.argv.includes('merged')) {  // prints answers.merged, the merged PRs
  console.log(JSON.stringify(answers.merged || []));
  process.exit(0);
}
if (verb === 'pr' && sub === 'list') {  // prints answers.lists[<--head branch>]
  console.log(JSON.stringify((answers.lists || {})[process.argv[process.argv.indexOf('--head') + 1]] || []));
  process.exit(0);
}
if (verb === 'pr' && sub === 'merge') {  // appends its arguments to merged.log
  fs.appendFileSync(path.join(dir, 'merged.log'), process.argv.slice(4).join(' ') + '\n');
  const gate = answers.gateMerge;
  while (gate && !fs.existsSync(gate) && fs.existsSync(path.dirname(gate))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  process.exit(0);
}
if (verb === 'pr' && sub === 'create') {
  if (answers.failCreate) { console.error(answers.failCreate); process.exit(1); }
  const log = path.join(dir, 'created.log');
  const n = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n---\n').length - 1 : 0;
  fs.appendFileSync(log, process.argv.slice(4).join(' ') + '\n' + fs.readFileSync(0, 'utf8') + '\n---\n');
  console.log('https://github.com/acme/widgets/pull/' + (101 + n));
  process.exit(0);
}
if (verb === 'label' && sub === 'create') {
  if (answers.failLabel) { console.error(answers.failLabel); process.exit(1); }
  answers.labels = (answers.labels || []).concat(process.argv[4]);
  writeAnswers(dir, JSON.stringify(answers));
  process.exit(0);
}
if (verb === 'pr' && sub === 'edit') {
  const add = process.argv.indexOf('--add-label');
  if (add > 0 && answers.labels && !answers.labels.includes(process.argv[add + 1])) { console.error('could not add label: \'' + process.argv[add + 1] + '\' not found'); process.exit(1); }
  const shown = (answers.prs || {})[process.argv[4]], remove = process.argv.indexOf('--remove-label');
  if (shown) {
    const names = (shown.labels || []).map((l) => l.name).filter((n) => !(remove > 0 && n === process.argv[remove + 1]));
    if (add > 0 && !names.includes(process.argv[add + 1])) names.push(process.argv[add + 1]);
    shown.labels = names.map((name) => ({ name }));
    writeAnswers(dir, JSON.stringify(answers));
  }
  fs.appendFileSync(path.join(dir, 'edited.log'), process.argv.slice(4).join(' ') + '\n');
  process.exit(0);
}
if (verb === 'pr' && sub === 'comment') {
  const log = path.join(dir, 'posted.log');
  const n = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n---\n').length : 1;
  fs.appendFileSync(log, process.argv[4] + '\n' + fs.readFileSync(0, 'utf8') + '\n---\n');
  console.log(process.argv[4] + '#issuecomment-' + (9000 + n));
  process.exit(0);
}
const asked = process.argv[4] && !process.argv[4].startsWith('--') ? process.argv[4] : execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
const pr = (answers.prs || {})[asked];
if (!pr) { console.error('no pull requests found for branch "' + asked + '"'); process.exit(1); }
console.log(JSON.stringify(pr));
