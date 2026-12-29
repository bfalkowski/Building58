// The temporary worktree folder goes to the repo's owner (relay/git-temp.ts), so git, which runs as that user in the container, can write it.
// The revert of the merge that turned main red. While the person has turned on Revert the merge that turned main red (Settings,
// off by default: it opens a change by itself, article 5), each pass looks at each red main that relay/main-ci.ts shows. It reads
// the newest push runs of the failing workflow once for each red run (gh run list), and names the culprit: the oldest failing
// run after the last run that passed, and the merge commit it ran on (gh api commits). When main has been red for
// revertRedMainMinutes (60) since that run, and no open task PR whose ticket fixes the red (relay/main-red-plan.ts fixes) has a
// green pipeline, and the merge changes none of CLAUDE.md, docs/constitution.md and .github/workflows, it makes a worktree
// of origin/<base>, runs git revert -m 1 there, pushes the branch revert-<pr>-<run>, opens the PR as the App with the run, the
// failing checks and the reverted PR in its body, and files the ticket "Re-land <title>", priority high (relay/main-revert-plan.ts).
// A merge with a protected file, or a revert that conflicts, is told once on the chat board and left to the person. Each culprit
// is kept in RELAY_MAIN_REVERT_FILE (main-revert.json in the state folder, the newest 200) before anything is made, so a second
// look at the same red run, a later red run of the same break, or a restart opens no second revert. A step that fails after
// the PR exists is retried for the ticket only. A record that a restart finds still started, with no PR, means the relay stopped
// while it opened the revert: the next sweep marks it skipped and tells the person once, so the break is not left unannounced.
// The revert PR is reviewed and merged by Autopilot while its switch is on (relay/autopilot.ts lookAtRevert, the rule in
// relay/main-revert-plan.ts mergeStep), and rec.top and rec.base keep the checkout and branch it reads main from.
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as gh from './gh.ts';
import * as mainCi from './main-ci.ts';
import * as mainRed from './main-red.ts';
import * as redPlan from './main-red-plan.ts';
import * as plan from './main-revert-plan.ts';
import * as ticketsModule from './tickets.ts';
import { oneLine } from './clean.ts';
import { handOver } from './git-temp.ts';
import { git } from './ref-mend.ts';
import { serial } from './repo-lock.ts';

const FILE = state.file('main-revert.json', 'RELAY_MAIN_REVERT_FILE');
const KEEP = 200;
const RETRY_MS = 60000;
const recs = files.load(FILE, {}, files.isRecord);
function save() {
  const keys = Object.keys(recs);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete recs[k];
  try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Main revert: could not save: ' + e.message); }
}
const keyOf = (channel, sha) => channel + '\n' + sha;
const interrupted = new Set(Object.keys(recs).filter((k) => recs[k].started && !recs[k].pr));
function settleInterrupted() {
  for (const k of interrupted) {
    const rec = recs[k];
    if (!rec || !rec.started || rec.pr) continue;
    const what = rec.culprit.pr ? 'PR #' + rec.culprit.pr : String(rec.culprit.sha).slice(0, 8);
    delete rec.started; rec.skipped = 'The relay stopped while it opened the revert of ' + what + '.'; save();
    chat.announce(rec.channel, 'Main is red and the relay stopped while it opened a revert of ' + what + '. Look for an open revert PR on GitHub. The relay opens no second revert, so it is left to the person.');
  }
  interrupted.clear();
}
const tickets = () => ticketsModule;
const FIELDS = 'databaseId,workflowName,status,conclusion,url,headSha,event,createdAt';

async function culpritOf(main) {
  const run = redPlan.runOf(main.run.url);
  if (!run) return null;
  const list = JSON.parse(await gh.run(['run', 'list', '--repo', run.repo, '--branch', main.branch, '--event', 'push', '--limit', '50', '--json', FIELDS], { timeout: 30000 }));
  const found = plan.firstRed(list, main.run.workflow);
  if (!found || !/^[0-9a-f]{40}$/.test(String(found.red.headSha))) return null;
  const commit = JSON.parse(await gh.run(['api', 'repos/' + run.repo + '/commits/' + found.red.headSha], { timeout: 30000 }));
  const message = String((commit.commit && commit.commit.message) || '');
  const parents = (commit.parents || []).length;
  return {
    culprit: { sha: found.red.headSha, pr: plan.prOf(message), title: plan.titleOf(message) || oneLine(message, 120), run: found.red.url, at: found.red.createdAt, parents },
    passed: found.passed, repo: run.repo, files: (commit.files || []).map((f) => f.filename),
  };
}

async function failingChecks(main) {
  const run = redPlan.runOf(main.run.url);
  try {
    const jobs = JSON.parse(await gh.run(['run', 'view', run.id, '-R', run.repo, '--json', 'jobs'], { timeout: 30000 })).jobs || [];
    return jobs.filter((j) => String(j.conclusion).toLowerCase() === 'failure').map((j) => j.name);
  } catch (e) { console.error('Main revert: could not read the failing checks of ' + main.run.url + ': ' + e.message); return []; }
}

async function openFixes(channel, main, red) {
  const all = await tickets().listAll(channel);
  const out = [];
  for (const task of tasks.list(channel)) {
    if (!task.pr || task.state === 'done' || (task.base || main.branch) !== main.branch) continue;
    const mine = all.find((t) => t.id === task.ticket);
    if (!mine || !redPlan.fixes(mine, red)) continue;
    try { const pr = await gh.pr(task.pr, task.repo); if (pr.state === 'OPEN') out.push({ url: task.pr, rollup: pr.statusCheckRollup }); } catch (e) { throw new Error('could not read ' + task.pr + ': ' + e.message); }
  }
  return out;
}

async function openRevert(top, repo, base, got, red, passed, checks) {
  const c = got.culprit, branch = plan.branchOf(c.pr || c.sha.slice(0, 8), redPlan.runOf(red.url).id);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'main-revert-'));
  const gone = () => fs.rmSync(folder, { recursive: true, force: true });
  try {
    handOver(folder, top);
    await serial(top, async () => {
      await git(top, ['fetch', 'origin', base]);
      await git(top, ['worktree', 'add', '--detach', folder, 'origin/' + base]);
    });
    const who = (await git(top, ['config', 'user.name']).catch(() => '')) && (await git(top, ['config', 'user.email']).catch(() => '')) ? [] : ['-c', 'user.name=Building58 room', '-c', 'user.email=room@building58.invalid'];
    try { await git(folder, [...who, 'revert', ...(c.parents > 1 ? ['-m', '1'] : []), '--no-edit', c.sha]); } catch (e) { await git(folder, ['revert', '--abort']).catch(() => {}); return { conflict: e.message }; }
    await git(folder, ['push', 'origin', 'HEAD:refs/heads/' + branch], { timeout: 120000 });
    const title = 'Revert ' + (c.pr ? 'PR #' + c.pr + ': ' : '') + oneLine(c.title, 100);
    let url;
    try { url = oneLine(await gh.run(['pr', 'create', '--repo', repo, '--base', base, '--head', branch, '--title', title, '--body-file', '-'], { cwd: top, input: plan.body(c, red, passed, checks), timeout: 60000 }), 300).split(' ').pop(); } catch (e) {
      await git(folder, ['push', 'origin', '--delete', branch]).catch(() => {});
      throw e;
    }
    return { url, branch };
  } finally {
    await serial(top, () => git(top, ['worktree', 'remove', '--force', folder])).catch(() => {});
    gone();
  }
}

async function ticketFor(channel, rec, main, red) {
  const [status, out] = await tickets().fileAsRelay(channel, Object.assign(plan.filing(rec.culprit, red, rec.pr), { repo: main.repo, base: main.branch }));
  if (status >= 400) throw new Error('could not file the Re-land ticket: ' + out.message);
  rec.ticket = out.ticket.id; save();
  chat.announce(channel, 'The relay opened ' + rec.pr + ', a revert of ' + (rec.culprit.pr ? 'PR #' + rec.culprit.pr : rec.culprit.sha.slice(0, 8)) + ', because main stayed red. Ticket ' + rec.ticket + ' re-lands it fixed.');
}

const found = new Map<any, any>();
const failedAt = new Map<any, any>();
async function look(channel, main) {
  const red = mainRed.recOf(channel, main.run.url) || { url: main.run.url, workflow: main.run.workflow, at: main.run.at, branch: main.branch, tests: { names: [], files: [] } };
  const key = keyOf(channel, main.run.url);
  if (Date.now() - (failedAt.get(key) || 0) < RETRY_MS) return;
  try {
    if (!found.has(key)) { const named = await culpritOf(main); if (!named) return; found.set(key, named); }
    const got = found.get(key);
    const done = Object.values<any>(recs).filter((r) => r.channel === channel && (r.pr || r.skipped || r.started)).map((r) => r.culprit.sha);
    const prior = recs[keyOf(channel, got.culprit.sha)];
    if (prior && prior.pr && !prior.ticket) { await ticketFor(channel, prior, main, red); return; }
    const waitMs = config.get('revertRedMainMinutes') * 60000;
    const d = plan.judge({ red: Object.assign({}, red, { at: got.culprit.at }), culprit: got.culprit, now: Date.now(), waitMs, files: got.files, done, fixPrs: await openFixes(channel, main, red) });
    if (d.act === 'person') {
      recs[keyOf(channel, got.culprit.sha)] = { channel, culprit: got.culprit, skipped: d.why, at: new Date().toISOString() }; save();
      chat.announce(channel, 'Main is red since ' + oneLine(got.culprit.at, 16).replace('T', ' ') + ' UTC. ' + d.why + ' The relay opened no revert.');
      return;
    }
    if (d.act !== 'revert') return;
    const rec: Record<string, any> = recs[keyOf(channel, got.culprit.sha)] = { channel, culprit: got.culprit, started: true, at: new Date().toISOString() }; save();
    const made = await openRevert(main.repo, got.repo, main.branch, got, red, got.passed, await failingChecks(main));
    if (made.conflict) {
      delete rec.started; rec.skipped = 'The revert does not apply to ' + main.branch + ': ' + oneLine(made.conflict, 160); save();
      chat.announce(channel, 'Main is red and the relay could not revert PR #' + got.culprit.pr + ' cleanly. It is left to the person.');
      return;
    }
    rec.pr = made.url; rec.top = main.repo; rec.base = main.branch; rec.red = red.url; save();
    await ticketFor(channel, rec, main, red);
  } catch (e) {
    failedAt.set(key, Date.now());
    const rec = recs[keyOf(channel, (found.get(key) || { culprit: {} }).culprit.sha)];
    if (rec && rec.started && !rec.pr) { delete recs[keyOf(channel, rec.culprit.sha)]; save(); }
    console.error('Main revert: ' + e.message);
  }
}

let sweeping = false;
async function sweep() {
  settleInterrupted();
  if (sweeping || gh.paused() || !config.get('revertRedMain')) return;
  sweeping = true;
  try { for (const channel of tasks.channels()) for (const main of mainCi.redOf(channel)) await look(channel, main); } finally { sweeping = false; }
}

function needsOf(channel) {
  const red = mainCi.redOf(channel);
  return Object.values<any>(recs).filter((r) => r.channel === channel && r.pr && r.red && red.some((m) => m.run && m.run.url === r.red)).map((r) => {
    const what = r.culprit.pr ? 'PR #' + r.culprit.pr : String(r.culprit.sha).slice(0, 8);
    return { url: r.red, line: 'Main stayed red, so the relay opened ' + r.pr + ', a revert of ' + what + (r.ticket ? ' (ticket ' + r.ticket + ' re-lands it fixed)' : '') + '. Review and merge it. ' + r.red };
  });
}

const recOf = (channel, sha) => recs[keyOf(channel, sha)] || null;
const opened = (channel) => Object.values<any>(recs).filter((r) => r.channel === channel && r.pr && r.top && r.base);
function begin() { config.every('chatPollSeconds', sweep, 1000); }

export { begin, sweep, recOf, opened, needsOf };
