// The temporary index copy goes to the checkout's owner (relay/git-temp.ts), so git, which runs as that user in the container, can write it.
// Warns when two open tasks change the same file, so two Devs learn it before the merge and not at it. The rules for a
// pair and its note are in relay/overlap-plan.ts. This file reads each open task's checkout with git and adds the notes. It reads the tickets only for a ticket that is the later one of a pair, so a room with no shared file asks the ticket store for nothing.
//
// For each open task that has a ticket and a checkout, it reads the files the task changes against its base: the
// committed and uncommitted changes since the merge base (git diff), and the untracked files that are not ignored.
// It also counts the lines added and removed (git diff --numstat, and the lines of each untracked text file up to 1 MB),
// which a desk on the Floor shows. Every git call runs with --no-optional-locks, and the two that look at the files run on a
// private copy of the checkout's index, because git diff refreshes the index it reads. So a read never locks or changes
// a Dev's checkout. A checkout git cannot read is left out of the pass, and the next pass tries it again.
//
// When two open tasks of one repo share a file, the ticket of the later task gets one note from the relay that names the
// file and the other ticket. Each pair is noted once: a ticket that already has the note is not noted again, also after a
// restart. A note the ticket can never take (it keeps its notes, or it is gone) is not tried again until the relay restarts, and one that failed for another reason is tried again at the next pass.
// Nothing stops a Dev or merges for it. The desk of each Dev shows the lines and the overlaps (relay/floor.ts, of).
//
// The diff starts at the nearer of the merge bases with the task's base branch and its remote ref, so a stale remote ref
// does not list the files a Dev merged in from the base. A task whose read fails keeps its last lines on the Floor.
//
// It runs when the relay starts, when a task is created or changes state, and every 2 minutes (RELAY_OVERLAP_SECONDS sets the seconds, for tests). A pass that is already running is not started again:
// the next one runs when it ends.
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as tasks from './tasks.ts';
import * as ticketsModule from './tickets.ts';
import * as plan from './overlap-plan.ts';
import { handOver } from './git-temp.ts';
import { baseRefLater } from './base-ref.ts';

const EVERY_MS = 2 * 60 * 1000;
const MAX_UNTRACKED_BYTES = 1024 * 1024;
const seen = new Map();
const ASKED = new Set();
let running = null, again = false, logging = console.log;

const git = (cwd, args, env?) => new Promise<string>((resolve, reject) => execFile('git', ['--no-optional-locks'].concat(args), { cwd, timeout: 15000, maxBuffer: 64 * 1024 * 1024, env: Object.assign({}, process.env, env) }, (e, out) => (e ? reject(e) : resolve(String(out)))));
const parts = (out) => out.split('\0').filter(Boolean);

function linesOfFile(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > MAX_UNTRACKED_BYTES) return 0;
    const text = fs.readFileSync(file);
    if (text.includes(0)) return 0;
    let n = 0;
    for (const b of text) if (b === 10) n++;
    return text.length && text[text.length - 1] !== 10 ? n + 1 : n;
  } catch (e) { return 0; }
}

async function mergeBaseOf(cwd, task) {
  const refs = [await baseRefLater(cwd, task.base), task.base].filter((r, i, all) => r && all.indexOf(r) === i);
  let best = null;
  for (const ref of refs) {
    const mb = (await git(cwd, ['merge-base', ref, 'HEAD']).catch(() => '')).trim();
    if (!mb) continue;
    const ahead = Number((await git(cwd, ['rev-list', '--count', mb + '..HEAD']).catch(() => '0')).trim());
    if (!best || ahead < best.ahead) best = { mb, ahead };
  }
  return best ? best.mb : null;
}

async function withIndexCopy(cwd, read) {
  const real = path.resolve(cwd, (await git(cwd, ['rev-parse', '--git-path', 'index'])).trim());
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'overlap-index-'));
  try {
    handOver(folder, cwd);
    if (fs.existsSync(real)) { fs.copyFileSync(real, path.join(folder, 'index')); handOver(path.join(folder, 'index'), cwd); }
    return await read({ GIT_INDEX_FILE: path.join(folder, 'index') });
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

async function changesOf(task) {
  const cwd = task.worktree;
  if (!cwd || !fs.existsSync(cwd)) return null;
  try {
    const from = await mergeBaseOf(cwd, task);
    if (!from) return null;
    const [tracked, untracked] = await withIndexCopy(cwd, async (env) => [
      parts(await git(cwd, ['diff', '--numstat', '--no-renames', '-z', from], env)),
      parts(await git(cwd, ['ls-files', '-z', '--others', '--exclude-standard'], env)),
    ]);
    const files = new Set<string>();
    let added = 0, removed = 0;
    for (const row of tracked) {
      const [a, r, ...name] = row.split('\t');
      files.add(name.join('\t'));
      added += Number(a) || 0; removed += Number(r) || 0;
    }
    for (const f of untracked) {
      files.add(f);
      added += linesOfFile(path.join(cwd, f));
    }
    return { files: [...files].sort(), added, removed };
  } catch (e) { return null; }
}

const openTask = (t) => t.ticket && t.worktree && t.state !== 'done';

async function passFor(channel, deps) {
  const read = [];
  for (const t of deps.tasks(channel).filter(openTask)) {
    const c = await deps.changes(t);
    if (c) read.push({ task: t, c });
  }
  const rows = read.map(({ task, c }) => ({ ticket: String(task.ticket), repo: task.repo || '', began: task.createdAt || 0, files: c.files }));
  const overlaps = plan.overlapsOf(rows);
  const tried = deps.tried || ASKED;
  const had = new Map();
  for (const ticket of new Set(plan.pairsOf(rows).map((p) => p.later))) had.set(ticket, await deps.notesOf(ticket));
  const wanted = plan.toNote(rows, (id) => had.get(id) || []).filter((n) => !tried.has(channel + '\n' + n.ticket + '\n' + n.other));
  for (const n of wanted) {
    try { await deps.note(channel, n.ticket, n.text); tried.add(channel + '\n' + n.ticket + '\n' + n.other); logging('Noted on ' + n.ticket + ' that it shares a file with ' + n.other + '.'); } catch (e) { if (e.permanent) tried.add(channel + '\n' + n.ticket + '\n' + n.other); logging('Could not note the overlap of ' + n.ticket + ' with ' + n.other + (e.permanent ? '' : ', so it tries again') + ': ' + e.message); }
  }
  const current = new Set(deps.tasks(channel).filter(openTask).map((t) => channel + '\n' + t.id));
  for (const { task, c } of read) {
    seen.set(channel + '\n' + task.id, { added: c.added, removed: c.removed, files: c.files.length, overlaps: overlaps.get(String(task.ticket)) || [] });
  }
  for (const key of [...seen.keys()]) if (key.startsWith(channel + '\n') && !current.has(key)) seen.delete(key);
  return wanted;
}

async function once() {
  for (const channel of tasks.channels()) {
    await passFor(channel, {
      tasks: tasks.list,
      changes: changesOf,
      notesOf: async (id) => ((await ticketsModule.listAll(channel).catch(() => [])).find((t: any) => String(t.id) === String(id)) || {}).notes || [],
      note: async (c, id, text) => {
        const out = await ticketsModule.noteAsRelay(c, id, text);
        if (out && out[1] && out[1].ok) return;
        const gone = !out || !out[1] || ['notes_full', 'no_ticket'].includes(out[1].error);
        throw Object.assign(new Error((out && out[1] && out[1].message) || 'no such ticket'), { permanent: gone });
      },
    });
  }
}

function sweepNow() {
  if (running) { again = true; return running; }
  running = once().catch((e) => { logging('Could not compare the files of open tasks: ' + e.message); }).then(() => {
    running = null;
    if (again) { again = false; sweepNow(); }
  });
  return running;
}

function of(channel, taskId) {
  return seen.get(channel + '\n' + taskId) || null;
}

function begin({ log }) {
  logging = log || console.log;
  sweepNow();
  tasks.events.on('created', () => { sweepNow(); });
  tasks.events.on('state', () => { sweepNow(); });
  setInterval(sweepNow, Number(process.env.RELAY_OVERLAP_SECONDS) * 1000 || EVERY_MS).unref();
}

export { begin, sweepNow, of, changesOf, passFor, EVERY_MS };
