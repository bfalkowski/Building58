// Checkouts: a session's own git worktree, so sessions added on one folder cannot change each other's
// files or the folder itself. Add worker gets one on a new branch, and an automatic PR review gets
// one at the PR's latest commit. Tasks have their own (relay/tasks.ts).
//
// A review of a PR types the reviewer's first step (mattpocock-skills:code-review) as the first line, then the
// prompt and the reviewer brief. With that skill not installed it types the prompt and brief alone. After the prompt it
// adds readBlock of office/reviews.js: the commit the checkout holds, and the title and cleaned body of the PR's ticket (a
// line that there is none when the ticket store has none), so a push during the review changes what the reviewer reads.
//
// After the ticket, readBlock adds the notes the person wrote on the ticket (by 'you', no role), newest kept, in a second
// fence, up to 2000 characters, with a line that says how many older ones are left out and that they count as part of the ask.
// Notes from sessions and comments on the GitHub issue stay out. The person's follow-up lines typed to the Dev are not stored
// anywhere the relay can read, so the reviewer does not get them.
//
// cleanTicket removes control characters from the ticket and keeps it whole. readBlock of office/reviews.js cuts it to 8000
// characters with fitTicket: the acceptance criteria whole first, then What to build, then the rest from the start, and a
// line outside the fence says how many characters are left out and to run ticket.ts show. promptFor builds the whole prompt
// and, when it runs past terminal.MAX_PROMPT with the ticket block in, asks readBlock for a smaller limit until it fits (the
// same function, so the line stays right), so the block is counted and the review is not refused for it.
//
// reviewPrompt builds that text from the prompt, the reviewer's checkout and the ask, and never from a task's skill set, so
// the reviews of the two sides of a head-to-head (relay/head-to-head.ts) read the same brief and name no set. A body with
// set and info: true is the second reviewer of a reviewer head-to-head: it reads the brief of that set, its terminal is
// marked info, and it does not tell the room's review count which commit it read (reviewSeen).
//
// At start the sweep also prunes the checkouts of each known repo whose folder is gone (relay/prune-checkouts.ts).
//
// A checkout nobody can miss goes when its session ends. The rest wait in the panel for Clean up.
//
// A copy of a ref, such as refs/stash 2, that iCloud or Finder made in a synced folder, makes git fetch fail with
// bad object, even when the commit it holds exists. A review's fetch or checkout takes such a file away and tries
// again (mending). It deletes the file when its commit is missing or another ref already reaches it. Otherwise it
// moves the commit to a valid name under refs/office/rescued/, so git gc cannot prune it. The log says which, and an
// error after a move names it too. A copy with no hash and no ref: line is kept. It and any other bad ref are
// named, with their file, in the error the review gives.
// Like the terminal, this answers only the room page on this machine, while RELAY_TERMINAL=1.
import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import * as delivery from './delivery.ts';
import { mending, batchSsh } from './ref-mend.ts';
import { oneLine, keepLines } from './clean.ts';
import { pageScript } from './page-script.ts';
import * as terminal from './terminal.ts';
import * as tasks from './tasks.ts';
import { serial } from './repo-lock.ts';
import { pruneGone } from './prune-checkouts.ts';
import * as gh from './gh.ts';
import * as ticketsModule from './tickets.ts';
import * as skillsModule from './skills.ts';
import * as rulesModule from './rules.ts';
import * as seatReceipt from './seat-receipt.ts';
import * as lessonsModule from './lessons.ts';
import { keeper } from './brief-parts.ts';
import type { Piece } from './brief-parts.ts';
import * as worktrees from './worktrees.ts';
import * as history from './ticket-history.ts';
import { claim } from './lockfile.ts';
import * as hooks from './hooks.ts';
import { localOnly } from './local-only.ts';
import { git, linkModules, writeStubEnv, mainCheckout } from './tasks.ts';
import * as reviewerLogin from './reviewer-login.ts';

const FILE = state.file('checkouts.json', 'RELAY_CHECKOUTS_FILE');
const PR_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)$/;
const OLD_NAME_FOLLOWS = /^[RC]/;

const ownsFile = claim(FILE);
let store = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOfLists);
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save checkouts to ' + FILE + ': ' + e.message); }
}
const listOf = (channel) => store[channel] || (store[channel] = []);
function forget(channel, c) { store[channel] = listOf(channel).filter((x) => x !== c); save(); }

const statusOf = (c) => tasks.statusOf(c.path);
async function leftBehind(c) {
  if (!fs.existsSync(c.path)) return null;
  const files = [], status = await statusOf(c);
  for (let i = 0; i < status.length; i++) { files.push(status[i].slice(3)); if (OLD_NAME_FOLLOWS.test(status[i])) i++; }
  const moved = (await git(c.path, ['rev-parse', 'HEAD'])) !== c.commit;
  if (!files.length && !moved) return null;
  return 'It holds ' + [files.length ? 'files: ' + files.slice(0, 5).join(', ') + (files.length > 5 ? ' and ' + (files.length - 5) + ' more' : '') : '', moved ? 'new commits' : ''].filter(Boolean).join(', and ') + '.';
}
const refuseNested = (c) => tasks.refuseNested(c.repo, c.path);
async function remove(c) {
  if (!fs.existsSync(c.repo)) return [];
  await refuseNested(c);
  const kept = [];
  if (fs.existsSync(c.path)) {
    const head = await git(c.path, ['rev-parse', 'HEAD']);
    const onBranch = await git(c.path, ['symbolic-ref', '-q', 'HEAD']).catch(() => null);
    const saved = !onBranch && head !== c.commit ? 'kept-' + c.id : null;
    const own = onBranch && onBranch !== 'refs/heads/' + c.branch ? onBranch.replace(/^refs\/heads\//, '') : null;
    if (saved) await git(c.repo, ['branch', saved, head]);
    try { await serial(c.repo, () => git(c.repo, ['worktree', 'remove', c.path])); } catch (e) {
      if (saved) await git(c.repo, ['branch', '-D', saved]).catch(() => {});
      throw e;
    }
    if (saved) kept.push(saved);
    if (own) kept.push(own);
  } else await serial(c.repo, () => git(c.repo, ['worktree', 'prune']));
  if (c.ref) await git(c.repo, ['update-ref', '-d', c.ref]).catch(() => {});
  if (c.branch) {
    const tip = await git(c.repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/' + c.branch]).catch(() => null);
    if (tip === c.commit) await git(c.repo, ['branch', '-D', c.branch]).catch(() => kept.push(c.branch));
    else if (tip) kept.push(c.branch);
  }
  return kept;
}
const LEAD_KEEPS = 'The Lead\'s session runs, or last ran, in this checkout, and Bring back needs it. Make another session the Lead first.';
const turns = new Map();
function inTurn(c, fn) {
  const run = (turns.get(c) || Promise.resolve()).then(fn);
  const done = run.catch(() => {}).then(() => { if (turns.get(c) === done) turns.delete(c); });
  turns.set(c, done);
  return run;
}
const settle = (channel, c, spoke, log) => inTurn(c, async () => {
  try {
    if (!listOf(channel).includes(c)) return;
    if (c.kind === 'worker' && spoke) return;
    if (terminal.runningIn(c.path) || terminal.failedIn(c.path) || terminal.leadIn(c.path)) return;
    const left = await leftBehind(c);
    if (left) { c.left = left; save(); return; }
    await remove(c);
    forget(channel, c);
  } catch (e) { log('Could not clean up ' + c.path + ': ' + e.message); }
});
async function sweep() {
  if (!ownsFile) return;
  await pruneGone(Object.values<any>(store).flat().map((c) => c.repo).concat(tasks.channels().flatMap((ch) => tasks.list(ch).map((t) => t.repo))), console.error);
  for (const channel of Object.keys(store)) {
    for (const c of listOf(channel).filter((x) => x.kind === 'reviewer' || x.kind === 'pm')) await settle(channel, c, false, console.error);
  }
}
function onExitFor(channel, cwd, log) {
  const c = cwd && listOf(channel).find((x) => cwd === x.path || cwd.startsWith(x.path + path.sep));
  return c ? (t) => settle(channel, c, t.spoke, log) : undefined;
}

const SSH = process.env.RELAY_SSH_CMD || 'ssh';
const GITHUB_HOSTS = ['github.com', 'www.github.com', 'ssh.github.com'];
function parseRemote(url) {
  let m = url.match(/^((?:https?|ssh|git|git\+ssh|ssh\+git):\/\/(?:[^/@]+@)?([^/:@]+)(?::\d+)?\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
  if (m) return { prefix: m[1], host: m[2].toLowerCase(), repo: m[3], ssh: !/^(https?|git):/i.test(m[1]) };
  m = url.match(/^((?:[^/@:]+@)?([^/:@]+):)(?!\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/);
  if (m) return { prefix: m[1], host: m[2].toLowerCase(), repo: m[3], ssh: true };
  return null;
}
function sshHostname(host): Promise<string | null> {
  return new Promise((resolve) => {
    if (host.startsWith('-')) return resolve(null);
    execFile(SSH, ['-G', host], { timeout: 5000 }, (err, stdout) => {
      const m = !err && String(stdout).match(/^hostname\s+(\S+)/mi);
      resolve(m ? m[1].toLowerCase() : null);
    });
  });
}
async function onGitHub(r) {
  if (GITHUB_HOSTS.includes(r.host)) return true;
  return r.ssh && GITHUB_HOSTS.includes(await sshHostname(r.host));
}
async function githubRemotes(folder) {
  const lines = await git(folder, ['config', '--get-regexp', '^remote\\..*\\.url$']).catch(() => '');
  const found = [];
  for (const line of lines.split('\n')) {
    const m = line.match(/^remote\.(.+)\.url\s+(.+)$/);
    if (!m) continue;
    const expanded = await git(folder, ['ls-remote', '--get-url', m[1]]).catch(() => m[2]);
    for (const url of new Set([m[2], expanded])) {
      const r = parseRemote(url);
      if (r && await onGitHub(r)) found.push(Object.assign(r, { name: m[1] }));
    }
  }
  return found;
}
async function sourceFor(folder, owner, name) {
  const remotes = await githubRemotes(folder), want = (owner + '/' + name).toLowerCase();
  const own = remotes.find((r) => r.repo.toLowerCase() === want);
  if (own) return { remote: own.name };
  if (!remotes.length) return null;
  const urls = remotes.map((r) => r.prefix + owner + '/' + name + '.git').concat('https://github.com/' + owner + '/' + name + '.git');
  return { urls: [...new Set(urls)] };
}
const ROOM = path.join(import.meta.dirname, '..');
const isCloneOf = async (top, owner, name) => !!(top && ((await sourceFor(top, owner, name)) || {}).remote);
async function roomCloneOf(channel, owner, name) {
  const tickets = await ticketsModule.listAll(channel).catch(() => []);
  for (const folder of new Set([ROOM].concat(tickets.map((t) => t.repo).filter(Boolean)))) {
    const top = fs.existsSync(folder) && await git(folder, ['rev-parse', '--show-toplevel']).catch(() => null);
    if (await isCloneOf(top, owner, name)) return top;
  }
  return null;
}
async function roomCloneFor(channel, pr) {
  const m = String(pr).match(PR_URL);
  return m ? roomCloneOf(channel, m[1], m[2]).catch(() => null) : null;
}
const roomKnows = async (channel, pr) => !!(await roomCloneFor(channel, pr));
async function reviewTop(channel, top, from, pr, log) {
  const [, owner, name] = pr.match(PR_URL);
  if (await isCloneOf(top, owner, name)) return top;
  const room = await roomCloneOf(channel, owner, name);
  if (!room) return top;
  log(from + ' is not a clone of ' + owner + '/' + name + ', so the review of ' + pr + ' uses ' + room + '.');
  return room;
}
function quietEnv(env) {
  const own = env.SSH_ASKPASS ? { SSH_ASKPASS_REQUIRE: env.SSH_ASKPASS_REQUIRE || 'prefer' } : { SSH_ASKPASS: '/usr/bin/false', SSH_ASKPASS_REQUIRE: 'force' };
  return Object.assign({}, env, { GIT_TERMINAL_PROMPT: '0' }, own);
}
const noPrompt = async (top) => ({ timeout: 30000, env: await batchSsh(top, quietEnv(process.env)) });
const unsecret = (text) => String(text).replace(/(\/\/)[^/@\s]+@/g, '$1');
const hasCommits = (top) => git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).then(() => true, () => false);
const PR_VIEW = 'headRefName,headRefOid,headRepository,headRepositoryOwner';
async function fetchRef(top, source, refspec, pr, owner, name, log) {
  const fetch = ['fetch', '--no-write-fetch-head', '--no-tags'];
  if (source.remote) {
    try { await serial(top, async () => mending(top, fetch.concat(source.remote, refspec), await noPrompt(top), log)); return null; } catch (e) { return 'Could not fetch ' + pr + ': ' + unsecret(e.message); }
  }
  const failed = [];
  for (const url of source.urls) {
    try { await serial(top, async () => mending(top, fetch.concat(url, refspec), await noPrompt(top), log)); return null; } catch (e) { failed.push(unsecret(url + ': ' + e.message)); }
  }
  return 'No remote of ' + top + ' is ' + owner + '/' + name + ', and fetching ' + pr + ' from its own repo failed. ' + failed.join(' ');
}
async function fetchBranch(c, top, source, pr, owner, name, log) {
  let view;
  try { view = JSON.parse(await gh.run(['pr', 'view', pr, '--json', PR_VIEW], { cwd: top })); } catch (e) { return 'gh could not name its branch: ' + oneLine(e.message, 200); }
  const branch = view.headRefName, oid = view.headRefOid, from = view.headRepository && view.headRepositoryOwner && view.headRepositoryOwner.login + '/' + view.headRepository.name;
  if (!branch || !oid || !from) return 'GitHub has no head branch for it, so it may be from a deleted fork.';
  const own = from.toLowerCase() === (owner + '/' + name).toLowerCase();
  const target = own ? source : { urls: ['https://github.com/' + from + '.git'] };
  const failed = await fetchRef(top, target, '+refs/heads/' + branch + ':' + c.ref, pr, owner, name, log);
  if (failed) return 'Could not fetch its branch ' + branch + ' from ' + from + ': ' + failed;
  const got = await git(top, ['rev-parse', c.ref]);
  if (got === oid) return null;
  await git(top, ['update-ref', '-d', c.ref]).catch(() => {});
  return 'Its branch ' + branch + ' on ' + from + ' is at ' + got.slice(0, 7) + ', not ' + oid.slice(0, 7) + ', the head GitHub names, so it was not used.';
}
async function forReview(c, top, pr, unlessAt, log) {
  const [, owner, name, number] = pr.match(PR_URL);
  const source = await sourceFor(top, owner, name);
  if (!source) return [400, { ok: false, error: 'no_remote', message: top + ' has no remote at github.com, so it cannot review ' + pr + '.' }];
  c.ref = 'refs/office/review/' + c.id;
  if (!source.remote && !(await hasCommits(top))) return [400, { ok: false, error: 'no_commits', message: top + ' has no commits yet, so the relay cannot tell whether ' + pr + ' is of the same project. Review it from a clone of ' + owner + '/' + name + '.' }];
  const failed = await fetchRef(top, source, '+refs/pull/' + number + '/head:' + c.ref, pr, owner, name, log);
  if (failed) {
    const other = await fetchBranch(c, top, source, pr, owner, name, log);
    if (other) return [502, { ok: false, error: 'fetch', message: failed + ' The relay then tried the PR\'s branch by name. ' + other }];
  }
  c.commit = await git(top, ['rev-parse', c.ref]);
  if (source.urls && !(await git(top, ['merge-base', c.commit, 'HEAD']).then(() => true, () => false))) {
    await git(top, ['update-ref', '-d', c.ref]);
    return [400, { ok: false, error: 'unrelated', message: pr + ' shares no history with ' + top + ', so it is a PR of another project. Review it from a clone of ' + owner + '/' + name + '.' }];
  }
  if (unlessAt && c.commit === unlessAt) {
    await git(top, ['update-ref', '-d', c.ref]);
    return [200, { ok: true, unchanged: true, commit: c.commit }];
  }
  await serial(c.repo, () => mending(c.repo, ['worktree', 'add', '--detach', c.path, c.commit], undefined, log));
  return null;
}
async function forWorker(c, top) {
  c.commit = await git(top, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => null);
  if (!c.commit) return [409, { ok: false, error: 'no_commits', message: 'This repo has no commits yet, so it cannot have a second checkout. Tick Use this folder.' }];
  await serial(c.repo, () => git(c.repo, ['worktree', 'add', '-b', c.branch, c.path, c.commit]));
  return null;
}
const onReview = hooks.reviewSeen;
let askOf: Function = (channel) => hooks.autopilotView.fn.ask(channel);
const useAsk = (fn) => { askOf = fn; };
let making = 0;
async function create(channel, body, ctx, ask?) {
  making++;
  try { return await make(channel, body, ctx, ask); } finally { making--; }
}
async function make(channel, body, ctx, ask?) {
  const from = terminal.expand(body.from), pr = body.pr ? String(body.pr) : null;
  const prompt = body.prompt ? String(body.prompt) : '';
  const unlessAt = /^[0-9a-f]{40}$/.test(String(body.unlessAt || '')) ? String(body.unlessAt) : null;
  if (pr && !PR_URL.test(pr)) return [400, { ok: false, error: 'bad_pr', message: 'A PR link looks like https://github.com/owner/repo/pull/1.' }];
  if (prompt.length > terminal.MAX_PROMPT) return [400, { ok: false, error: 'bad_prompt', message: 'Keep the prompt to ' + terminal.MAX_PROMPT + ' characters.' }];
  const size = { cols: body.cols, rows: body.rows };
  const here = await git(from, ['rev-parse', '--show-toplevel']).catch(() => null);
  const top = pr ? await reviewTop(channel, here, from, pr, ctx.log) : here;
  if (!top && pr) return [400, { ok: false, error: 'no_repo', message: 'Need a git repo to review a PR: ' + from }];
  if (!top) { const r = terminal.start(channel, Object.assign({ cwd: from }, size), ctx); return [r.status, r.body]; }

  const repo = await mainCheckout(top), id = crypto.randomBytes(3).toString('hex'), kind = pr ? 'reviewer' : 'worker';
  const name = (pr ? 'review-' : 'worker-') + id;
  const c = { id, kind, repo, from, path: path.join(worktrees.dirFor(repo), name), branch: pr ? null : name, ref: null, pr, commit: null, createdAt: new Date().toISOString() };
  try {
    const refused = pr ? await forReview(c, top, pr, unlessAt, ctx.log) : await forWorker(c, top);
    if (refused) return refused;
    await linkModules(repo, c.path);
    if (!pr) await writeStubEnv(repo, c.path).catch((e) => ctx.log('Could not write a stub .env in ' + c.path + ': ' + e.message));
  } catch (e) {
    if (c.ref) await git(repo, ['update-ref', '-d', c.ref]).catch(() => {});
    return [500, { ok: false, error: 'git', message: e.message }];
  }
  const prefix = pr ? '' : await git(from, ['rev-parse', '--show-prefix']);
  const cwd = prefix && fs.existsSync(path.join(c.path, prefix)) ? path.join(c.path, prefix) : c.path;
  const parent = listOf(channel).find((x) => x.path === top);
  const started = terminal.start(channel, Object.assign({ cwd, from: pr && parent ? parent.from : from, title: pr ? 'Review PR #' + pr.split('/').pop() : null, role: pr ? 'reviewer' : null, pr }, size), ctx,
    (t) => settle(channel, c, t.spoke, ctx.log), { reviewOf: pr, info: !!(pr && body.info) });
  if (started.status >= 400) {
    await remove(c).catch((e) => ctx.log('Could not clean up ' + c.path + ': ' + e.message));
    return [started.status, started.body];
  }
  listOf(channel).push(c);
  save();
  if (pr && !body.info && hooks.reviewSeen.fn) hooks.reviewSeen.fn(channel, pr, c.commit, started.body.id);
  if (pr) { const noLogin = reviewerLogin.check(channel); if (noLogin) ctx.log('The review of ' + pr + ' started, but ' + noLogin); }
  if (pr) noteReviewer(channel, pr, started.body.id, body.by === 'Lead' ? 'Lead' : body.auto ? 'automatic review' : 'you');
  const skills = skillsModule;
  const first = pr ? skills.start('reviewer', { repo: top, any: true, set: body.set }) : null;
  const sink: Piece[] = [];
  const typed = prompt && pr ? await promptFor(channel, pr, c.commit, first, prompt, top, ask ? askOf(channel) : '', sink, body.set) : prompt;
  if (typed) {
    if (pr) seatReceipt.record(started.body.sessionId, 'reviewer', sink, { repo: top, lessons: lessonsOf(body.lessons) });
    delivery.promptOnce(channel, started.body.id, typed, seatReceipt.done(started.body.sessionId, (problem) => { if (problem) ctx.log('The review of ' + pr + ' did not get its prompt: ' + problem); }));
  }
  return [201, Object.assign({}, started.body, { checkout: view(channel, c) })];
}
const PM_NOTES = {
  no_remote: (c) => c.repo + ' has no remote for it.',
  unpushed: (c, r) => 'it is not on ' + r + '.',
  unreachable: (c, r) => r + ' could not be reached, so it may be behind.',
  has_local_commits: (c, r) => 'it has commits that ' + r + ' does not.'
};
const lessonsOf = (ids) => (Array.isArray(ids) ? lessonsModule.list().filter((l) => ids.includes(l.id)) : []);
function reviewPrompt(first, prompt, read, top, ask, sink?: Piece[], set?: string) {
  const kept = keeper(sink);
  return skillsModule.startWith(first, kept('prompt', prompt) + kept('read', read) + kept('skills', skillsModule.brief('reviewer', { repo: top, started: first, set }).trimEnd()) + kept('rules', rulesModule.brief().trimEnd()) + kept('ask', ask));
}
async function forPm(channel, { top, base, title, cols = undefined, rows = undefined, standing = undefined }, ctx) {
  making++;
  try {
    const own = { cwd: top, title, role: 'pm', cols, rows };
    const seat = standing ? { standing: true } : undefined;
    const repo = await mainCheckout(top), id = crypto.randomBytes(3).toString('hex');
    const c = { id, kind: 'pm', repo, from: top, path: path.join(worktrees.dirFor(repo), 'pm-' + id), branch: null, ref: null, pr: null, base, commit: null, createdAt: new Date().toISOString() };
    try {
      if (!(await tasks.hasBranch(repo, base))) throw new Error(base + ' has no commits yet');
      const checked = await tasks.checkRemote(repo, base);
      if (PM_NOTES[checked.state]) ctx.log('The PM reads ' + base + ' as it is here: ' + PM_NOTES[checked.state](c, checked.remote));
      c.commit = await git(repo, ['rev-parse', checked.start + '^{commit}']);
      await serial(repo, () => git(repo, ['worktree', 'add', '--detach', c.path, c.commit]));
      await linkModules(repo, c.path);
    } catch (e) {
      ctx.log('The PM reads ' + top + ' itself, with no checkout of its own: ' + unsecret(e.message));
      const r = terminal.start(channel, own, ctx, undefined, seat);
      return [r.status, r.body];
    }
    const r = terminal.start(channel, Object.assign(own, { cwd: c.path, from: top }), ctx, (t) => settle(channel, c, t.spoke, ctx.log), seat);
    if (r.status >= 400) {
      await remove(c).catch((e) => ctx.log('Could not clean up ' + c.path + ': ' + e.message));
      return [r.status, r.body];
    }
    listOf(channel).push(c);
    save();
    return [r.status, r.body];
  } finally { making--; }
}
function pmBaseOf(channel, cwd) {
  const c = cwd && listOf(channel).find((x) => x.kind === 'pm' && (cwd === x.path || cwd.startsWith(x.path + path.sep)));
  return c ? c.base : null;
}
const MAX_TICKET_TEXT = 20000, MAX_OWN_NOTE = 2000;
async function ticketOf(channel, pr) {
  const task = tasks.list(channel).find((x) => x.ticket && (x.pr === pr || x.history.some((h) => h.type === 'pr' && h.pr === pr)));
  const filed = task ? null : history.ticketOfPr(channel, pr);
  const on = task ? { id: task.ticket, at: task.ticketAt } : filed && { id: filed.id, at: filed.createdAt };
  if (!on || !hooks.findTicket.fn) return null;
  const t = await hooks.findTicket.fn(channel, on.id).catch(() => null);
  if (!t || (on.at && t.createdAt && on.at !== t.createdAt)) return null;
  return cleanTicket(t, history.typedBy(channel, on.id, on.at || t.createdAt));
}
const TICKET_CLI = path.join(import.meta.dirname, 'ticket.ts');
const ownNotes = (t) => (Array.isArray(t.notes) ? t.notes : []).filter((n) => n && n.text && n.by === 'you' && !n.role).map((n) => ({ at: oneLine(n.at, 40), text: keepLines(n.text, MAX_OWN_NOTE).trim() })).filter((n) => n.text);
const typedNotes = (typed) => typed.map((n) => ({ at: oneLine(n.at, 40), text: keepLines(n.text, MAX_OWN_NOTE).trim() })).filter((n) => n.text);
const merged = (notes, typed) => {
  const out = notes.slice();
  for (const n of typed) {
    let i = out.length;
    while (i > 0 && out[i - 1].at > n.at) i--;
    out.splice(i, 0, n);
  }
  return out;
};
const cleanTicket = (t, typed = []) => ({ id: oneLine(t.id, 40), title: oneLine(t.title, 200), body: keepLines(t.body, MAX_TICKET_TEXT).trim(), own: merged(ownNotes(t), typedNotes(typed)) });
async function promptFor(channel, pr, commit, first, prompt, top, ask, sink?: Piece[], set?: string) {
  const ticket = await ticketOf(channel, pr).catch(() => null);
  return fitPrompt(ticket, (limit, ownLimit) => { if (sink) sink.length = 0; return reviewPrompt(first, prompt, pageScript('reviews.js').readBlock({ ticket, head: commit, limit, ownLimit, cli: TICKET_CLI }), top, ask, sink, set); });
}
function fitPrompt(ticket, build) {
  let limit = 8000, own = 2000, typed = build(limit, own);
  while (ticket && typed.length > terminal.MAX_PROMPT && (limit > 0 || own > 0)) {
    const over = typed.length - terminal.MAX_PROMPT;
    if (limit > 0) limit = Math.max(0, Math.min(limit, ticket.body.length) - over);
    else own = Math.max(0, own - over);
    typed = build(limit, own);
  }
  return typed;
}
async function readBlockOf(channel, pr, commit) {
  const ticket = await ticketOf(channel, pr).catch(() => null);
  return pageScript('reviews.js').readBlock({ ticket, head: commit, cli: TICKET_CLI });
}
function noteReviewer(channel, pr, id, by) {
  const task = tasks.list(channel).find((x) => x.ticket && (x.pr === pr || x.history.some((h) => h.type === 'pr' && h.pr === pr)));
  const on = task ? { ticket: task.ticket, ticketAt: task.ticketAt, task: task.id } : history.ticketOfPr(channel, pr);
  const t = terminal.find(channel, id);
  if (on && t) history.add(channel, on, { stage: 'reviewer', role: 'reviewer', by, task: on.task, pr }, t);
}
const ownerOf = (c) => (c.kind === 'pm' ? 'the PM' : null);
const view = (channel, c) => Object.assign({}, c, { running: terminal.runningIn(c.path), owner: ownerOf(c) });
const clean = (channel, c, body) => inTurn(c, async () => {
  if (!listOf(channel).includes(c)) return [200, { ok: true, removed: c.id, branches: [] }];
  if (terminal.runningIn(c.path)) return [409, { ok: false, error: 'in_use', message: 'A session is still running in this checkout. Stop it first.' }];
  if (terminal.leadIn(c.path)) return [409, { ok: false, error: 'lead', message: LEAD_KEEPS }];
  let branches;
  try {
    if (fs.existsSync(c.repo) && fs.existsSync(c.path)) {
      const ignored = await tasks.unagreedIgnored(c.repo, c.path, body.ignored);
      if (ignored) return [409, { ok: false, error: 'ignored', ignored, message: 'This checkout holds files git ignores, and Clean up would delete them: ' + ignored.join(', ') }];
    }
    branches = await remove(c);
  } catch (e) { return [409, { ok: false, error: 'dirty', message: 'Git kept the checkout: ' + e.message }]; }
  forget(channel, c);
  return [200, { ok: true, removed: c.id, branches }];
});

async function handle(req, res, channel, rest, ctx) {
  const route = rest.match(/^\/checkouts(?:\/([0-9a-f]{6})\/(clean))?$/);
  if (!route) { if (!/^\/checkouts(\/|$)/.test(rest)) return false; ctx.problem(res, 404, 'not_found', 'Unknown checkout route.'); return true; }
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { ctx.problem(res, 404, 'terminal_off', 'Checkouts need the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  const [, id] = route;
  let out;
  if (!id && req.method === 'GET') out = [200, { ok: true, checkouts: listOf(channel).map((c) => view(channel, c)) }];
  else if (!id && req.method === 'POST') {
    const body = await ctx.readJson(req);
    out = await create(channel, body, ctx, !body.auto);
    if (body.pr && out[0] >= 400) ctx.log('No reviewer for ' + body.pr + ': ' + out[1].message);
    const task = body.pr && out[0] < 400 && !out[1].unchanged && tasks.list(channel).find((x) => x.pr === body.pr);
    if (task) { tasks.record(task, { type: 'review_asked', by: ctx.agent ? 'Lead' : 'you' }); tasks.save(); }
    if (out[1].unchanged) ctx.log('No follow-up review for ' + body.pr + ': it is still at ' + out[1].commit.slice(0, 7) + ', which the last review read.');
  }
  else if (id && req.method === 'POST') {
    const c = listOf(channel).find((x) => x.id === id);
    if (!c) { ctx.problem(res, 404, 'no_checkout', 'No such checkout on this channel.'); return true; }
    out = await clean(channel, c, await ctx.readJson(req));
  }
  if (!out) { ctx.problem(res, 404, 'not_found', 'Unknown checkout route.'); return true; }
  ctx.send(res, out[0], out[1]);
  return true;
}

const busy = () => making;
export { reviewPrompt, promptFor, fitPrompt, ticketOf, readBlockOf, cleanTicket, forPm, pmBaseOf, parseRemote, roomKnows, roomCloneFor, githubRemotes, unsecret, quietEnv, handle, create, sweep, onExitFor, onReview, useAsk, busy };
