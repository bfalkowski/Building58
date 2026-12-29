#!/usr/bin/env bun
// A small GitHub twin: stands in for gh for a hidden scenario (ticket 1359 part 3), with PRs, checks and comments kept in
// GITHUB_TWIN_DIR/state.json (relay/test/github-twin-state.ts) and each call appended to calls.log. What it copies, and nothing else:
//   gh config get -h github.com user       the twin's own login
//   gh pr view <link|number> --json a,b    those fields of that PR; no such PR fails as gh does
//   gh pr list [--head b] [--state s] --json a,b
//   gh pr comment <link> --body-file -     keeps the comment and prints its link
//   gh pr edit <link> --add-label x --remove-label y
//   gh api repos/o/r/issues/N/comments     the comments of that PR, as one array
// Every other call, and a --json field it does not copy, exits 2 with "github twin: not copied" and says what, so a scenario never
// passes on a call the twin only pretends to answer. The list is in docs/manual/github-twin.md.
import fs from 'fs';
import path from 'path';
import { load, save, urlOf } from './github-twin-state.ts';

const dir = process.env.GITHUB_TWIN_DIR;
const args = process.argv.slice(2);
fs.appendFileSync(path.join(dir, 'calls.log'), args.join(' ') + '\n');
const FIELDS = ['number', 'title', 'state', 'url', 'body', 'headRefName', 'baseRefName', 'labels', 'comments', 'statusCheckRollup', 'mergedAt', 'isDraft'];
const die = (code, text) => { console.error(text); process.exit(code); };
const notCopied = (what) => die(2, 'github twin: not copied: ' + what + '. The twin copies only the calls in docs/manual/github-twin.md.');
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; };
const state = load(dir);
const shape = (pr, fields) => Object.fromEntries(fields.map((f) => [f, f === 'url' ? urlOf(pr) : f === 'labels' ? pr.labels.map((name) => ({ name })) : pr[f]]));
const fieldsOf = () => {
  const list = String(flag('--json') || '').split(',').filter(Boolean);
  if (!list.length) notCopied(args.slice(0, 2).join(' ') + ' without --json');
  const bad = list.find((f) => !FIELDS.includes(f));
  if (bad) notCopied('--json field "' + bad + '"');
  return list;
};
const find = (link) => state.prs.find((p) => urlOf(p) === link || String(p.number) === String(link));
const [verb, sub] = args;

if (verb === 'config' && sub === 'get') { console.log(state.self); process.exit(0); }
if (verb === 'pr' && sub === 'view') {
  const pr = find(args[2]);
  if (!pr) die(1, 'no pull requests found for "' + args[2] + '"');
  console.log(JSON.stringify(shape(pr, fieldsOf())));
  process.exit(0);
}
if (verb === 'pr' && sub === 'list') {
  const fields = fieldsOf(), head = flag('--head'), want = (flag('--state') || 'open').toUpperCase();
  console.log(JSON.stringify(state.prs.filter((p) => (!head || p.headRefName === head) && (want === 'ALL' || p.state === want)).map((p) => shape(p, fields))));
  process.exit(0);
}
if (verb === 'pr' && sub === 'comment') {
  const pr = find(args[2]);
  if (!pr) die(1, 'no pull requests found for "' + args[2] + '"');
  if (flag('--body-file') !== '-') notCopied('pr comment without --body-file -');
  const id = 9000 + state.prs.reduce((n, p) => n + p.comments.length, 0) + 1;
  pr.comments.push({ id, author: { login: state.self }, body: fs.readFileSync(0, 'utf8') });
  save(dir, state);
  console.log(urlOf(pr) + '#issuecomment-' + id);
  process.exit(0);
}
if (verb === 'pr' && sub === 'edit') {
  const pr = find(args[2]);
  if (!pr) die(1, 'no pull requests found for "' + args[2] + '"');
  const add = flag('--add-label'), remove = flag('--remove-label');
  if (!add && !remove) notCopied('pr edit without a label');
  pr.labels = pr.labels.filter((l) => l !== remove);
  if (add && !pr.labels.includes(add)) pr.labels.push(add);
  save(dir, state);
  process.exit(0);
}
const route = verb === 'api' ? args.slice(1).find((a) => !a.startsWith('-')) : null;
const m = route && /^\/?repos\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)\/comments$/.exec(route.split('?')[0]);
if (m && !args.some((a) => /^(-X|--method|-f|-F|--input)$/.test(a))) {
  const pr = state.prs.find((p) => p.repo === m[1] && p.number === Number(m[2]));
  if (!pr) die(1, 'gh: Not Found (HTTP 404)');
  console.log(JSON.stringify(args.includes('--slurp') ? [pr.comments] : pr.comments));
  process.exit(0);
}
notCopied(args.join(' '));
