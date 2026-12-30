// Epics at work: the branch, the keeping of it, the landing PR and the routes. How an epic works is in relay/epic-plan.ts, and the
// state is in relay/epic-store.ts. This file runs git and gh and calls those.
//
//   make(channel, body)    the person's call (POST /channels/{channel}/epics {"name", "tickets": [ids]}; 401 for any session's token, which also
//                          cannot reach the route): checks createProblem, cuts epic/<id>-<name> from the tickets' base on the remote and in the
//                          repo, writes it as the base of each ticket (tickets.setBase), then keeps the epic. A failure leaves nothing half done: the
//                          bases already written go back and the branch is deleted, so the epic exists whole or not at all.
//   (setBase is the ticket's base writer, a parameter so a test can fail one step.)
//   look(channel, epic)    one pass for one open epic: merge the base into the branch when the branch is behind (a merge in a temporary
//                          worktree, never a rebase; a conflict is kept on the epic and shown on Needs you), read the newest runs on the
//                          branch (red is kept and shown), open the landing PR once every ticket is merged to the branch, and close the epic when the
//                          landing PR merged. A rejected ticket of the epic is kept on it (rejected) and shown on Needs you, since the epic cannot land. A pass that cannot reach git or gh, or cannot read the landing PR, changes nothing.
//   sweep()                look at each open epic of each channel, every 5 minutes (RELAY_EPIC_TICK_MS for a test), one at a time.
//   GET /channels/{channel}/epics   the epics of the channel.
// The landing PR is opened by the relay and merged only by the person. Needs you shows it (kind epic, a gate with the digest and reminders of
// relay/gates.ts) until it merges.
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as door from './gh.ts';
import * as mainCi from './main-ci.ts';
import * as store from './epic-store.ts';
import * as plan from './epic-plan.ts';
import { handOver } from './git-temp.ts';
import { localOnly } from './local-only.ts';
import { oneLine } from './clean.ts';

const EVERY_MS = Number(process.env.RELAY_EPIC_TICK_MS) > 0 ? Number(process.env.RELAY_EPIC_TICK_MS) : 5 * 60 * 1000;
const idOf = (channel) => 'E' + (store.listOf(channel).reduce((m, e) => Math.max(m, Number(String(e.id).slice(1)) || 0), 0) + 1);
const quiet = (fn) => fn().then(() => true, (e) => { console.error('Epic undo step failed: ' + oneLine(e.message, 200)); return false; });

async function undo(channel, repo, remote, branch, done) {
  for (const [id, base] of done) await quiet(() => tickets.setBase(channel, id, base));
  if (remote) await quiet(() => tasks.git(repo, ['push', remote, '--delete', branch]));
  await quiet(() => tasks.git(repo, ['branch', '-D', branch]));
}

async function make(channel, body, setBase = tickets.setBase): Promise<[number, any]> {
  const name = oneLine(String(body.name || ''), 120);
  const ids = Array.isArray(body.tickets) ? body.tickets.map((x) => String(x).trim()).filter(Boolean) : [];
  const all = await tickets.listAll(channel);
  const problem = plan.createProblem(name, ids, store.listOf(channel), all);
  if (problem) return [problem.error === 'no_ticket' ? 404 : 409, { ok: false, ...problem }];
  const list = [...new Set(ids)].map((id) => all.find((t) => t.id === id));
  const repo = list[0].repo, from = list[0].base || 'main', id = idOf(channel), branch = plan.branchOf(id, name);
  if (await tasks.hasBranch(repo, branch)) return [409, { ok: false, error: 'branch_exists', message: 'There is already a branch ' + branch + ' in ' + repo + '.' }];
  const checked = await tasks.checkRemote(repo, from);
  if (checked.state === 'unreachable') return [502, { ok: false, error: 'no_remote', message: 'The relay cannot reach ' + checked.remote + ' to cut ' + branch + ' from ' + from + '. Try again in a moment.' }];
  try { await tasks.git(repo, ['branch', '--no-track', branch, checked.start]); } catch (e) { return [500, { ok: false, error: 'git', message: 'Git could not cut ' + branch + ': ' + oneLine(e.message, 300) }]; }
  const remote = checked.remote && checked.state !== 'no_remote' ? checked.remote : null;
  if (remote) {
    try { await tasks.git(repo, ['push', remote, branch + ':refs/heads/' + branch]); } catch (e) {
      await quiet(() => tasks.git(repo, ['branch', '-D', branch]));
      return [502, { ok: false, error: 'push_failed', message: 'Git could not push ' + branch + ' to ' + remote + ': ' + oneLine(e.message, 300) }];
    }
  }
  const done = [];
  try {
    for (const t of list) { await setBase(channel, t.id, branch); done.push([t.id, t.base || from]); }
    store.add(channel, { id, name, branch, repo, from, remote, tickets: list.map((t) => t.id), state: 'open', landing: null, conflict: null, red: null, createdAt: new Date().toISOString() });
  } catch (e) {
    await undo(channel, repo, remote, branch, done);
    return [500, { ok: false, error: 'epic_failed', message: 'The epic was not made, and nothing is left of it: ' + oneLine(e.message, 300) }];
  }
  return [201, { ok: true, epic: store.listOf(channel).find((e) => e.id === id) }];
}

async function bring(epic, remote) {
  const ref = (b) => 'refs/remotes/' + remote + '/' + b;
  await tasks.git(epic.repo, ['fetch', '--quiet', '--no-tags', remote, '+refs/heads/' + epic.branch + ':' + ref(epic.branch), '+refs/heads/' + epic.from + ':' + ref(epic.from)]);
  const behind = await tasks.git(epic.repo, ['merge-base', '--is-ancestor', ref(epic.from), ref(epic.branch)]).then(() => false, () => true);
  return { behind, ref };
}

async function mergeBase(epic, remote, ref) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'epic-'));
  handOver(tmp, epic.repo);
  const dir = path.join(tmp, 'w');
  try {
    await tasks.git(epic.repo, ['worktree', 'add', '--detach', dir, ref(epic.branch)]);
    try {
      await tasks.git(dir, ['merge', '--no-edit', '-m', 'Merge ' + epic.from + ' into ' + epic.branch, ref(epic.from)]);
    } catch (e) {
      await quiet(() => tasks.git(dir, ['merge', '--abort']));
      return { conflict: oneLine(e.message, 200) };
    }
    try { await tasks.git(dir, ['push', remote, 'HEAD:refs/heads/' + epic.branch]); } catch (e) { return { conflict: 'the push of the merge was refused: ' + oneLine(e.message, 160) }; }
    return { conflict: null };
  } finally {
    await quiet(() => tasks.git(epic.repo, ['worktree', 'remove', '--force', dir]));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function redOf(epic) {
  const r = await door.exec(['run', 'list', '--branch', epic.branch, '--limit', '20', '--json', 'databaseId,workflowName,status,conclusion,url,headSha,event,createdAt'], { cwd: epic.repo, timeout: 20000 });
  if (r.err) return undefined;
  let runs;
  try { runs = JSON.parse(r.stdout); } catch (e) { return undefined; }
  const now = mainCi.stateOf((runs || []).map((x) => ({ ...x, event: 'push' })));
  return now.state === 'red' ? { workflow: now.run.workflow, url: now.run.url } : null;
}

async function landingState(epic) {
  const out = await door.run(['pr', 'view', epic.landing.url, '--json', 'state'], { cwd: epic.repo, timeout: 20000 }).catch(() => null);
  try { return JSON.parse(out).state; } catch (e) { return null; }
}

async function look(channel, epic) {
  const remote = epic.remote;
  if (remote) {
    const { behind, ref } = await bring(epic, remote);
    const step = plan.syncStep({ behind });
    if (!behind && epic.conflict) store.change(channel, epic.id, { conflict: null });
    if (step.act === 'merge-main') {
      const r = await mergeBase(epic, remote, ref);
      const now = r.conflict ? { why: r.conflict } : null;
      if (JSON.stringify(now) !== JSON.stringify(epic.conflict)) store.change(channel, epic.id, { conflict: now });
    }
    const red = await redOf(epic);
    if (red !== undefined && JSON.stringify(red) !== JSON.stringify(epic.red)) store.change(channel, epic.id, { red });
  }
  const all = await tickets.listAll(channel);
  const rejected = epic.tickets.filter((id) => (all.find((t) => t.id === id) || {}).status === 'rejected');
  if (JSON.stringify(rejected) !== JSON.stringify(epic.rejected || [])) store.change(channel, epic.id, { rejected });
  const merged = {};
  for (const id of epic.tickets) merged[id] = plan.mergedTo(epic, tasks.ofTicket(channel, all.find((t) => t.id === id) || { id }));
  const landing = epic.landing ? { state: await landingState(epic) } : null;
  if (landing && !landing.state) return;
  const step = plan.landingStep(epic, { merged, landing });
  if (step.act === 'landed') { store.change(channel, epic.id, { state: 'landed', conflict: null, red: null }); await tickets.listAll(channel); return; }
  if (step.act === 'closed') { if (!epic.landingClosed) store.change(channel, epic.id, { landingClosed: true }); return; }
  if (step.act !== 'open') return;
  const rows = epic.tickets.map((id) => { const t = all.find((x) => x.id === id) || { id, title: '' }; const task = tasks.ofTicket(channel, t); return { id, title: t.title, pr: task && task.pr }; });
  const out = await door.run(['pr', 'create', '--base', epic.from, '--head', epic.branch, '--title', 'Epic ' + epic.id + ': ' + oneLine(epic.name, 100), '--body', plan.landingBody(epic, rows)], { cwd: epic.repo, timeout: 60000 });
  const url = (String(out).match(/https:\/\/\S+\/pull\/(\d+)/) || [])[0];
  if (!url) throw new Error('gh did not name the landing PR: ' + oneLine(out, 200));
  store.change(channel, epic.id, { landing: { url, number: Number(url.split('/').pop()) } });
}

let sweeping = false;
async function sweep() {
  if (sweeping) return;
  sweeping = true;
  try {
    for (const channel of tasks.channels()) {
      for (const epic of store.listOf(channel).filter((e) => e.state === 'open')) {
        try { await look(channel, epic); } catch (e) { console.error('Epic ' + epic.id + ' could not be looked at: ' + oneLine(e.message, 300)); }
      }
    }
  } finally { sweeping = false; }
}
function begin() { setInterval(() => sweep(), EVERY_MS).unref(); }

async function handle(req, res, channel, rest, ctx) {
  if (rest !== '/epics') return false;
  const deny = localOnly(req, ctx.port);
  if (deny) { ctx.problem(res, 403, 'local_only', deny); return true; }
  if (req.method === 'GET') { ctx.send(res, 200, { ok: true, epics: store.listOf(channel) }); return true; }
  if (req.method !== 'POST') { ctx.problem(res, 404, 'not_found', 'Unknown epic route.'); return true; }
  if (ctx.agent) { ctx.problem(res, 401, 'unauthorized', 'Only the person makes an epic.'); return true; }
  const [status, out] = await make(channel, (await ctx.readJson(req)) || {});
  ctx.send(res, status, out);
  return true;
}

export { make, look, sweep, begin, handle };
