// What the relay does when an Update went back to the last good commit (relay/rollback.ts): it files one ticket in
// Triage for the failed commit, kind bug, priority high. The ticket names the failed commit, the PRs it brought in, why
// the check failed and the last lines the failed relay printed, with keys and tokens taken out (relay/scrub.ts).
// A second rollback on the same commit, or on a later commit while the ticket of an earlier failure is still open (main is
// still broken), adds a note to that ticket and files nothing. look is called by whatever sees
// a rollback (relay/update.ts, relay/relay-behind.ts), may be called again and again, and does each thing once: the
// records are kept in RELAY_ROLLBACK_TICKETS_FILE (rollback-tickets.json in the state folder), the newest 50, one per
// room and failed commit, with the time of each rollback it has seen. A ticket the store refuses is tried again after
// RETRY_MS. When it files a ticket it also sends one alert through relay/alert.ts (the room's name, the failed commit
// and a link, no key or token) to the room's one push channel, once per failed commit across all channels: the record keeps
// alerted, so a second rollback, a restart or another channel sends no new one. With no push channel set (NTFY_TOPIC or RELAY_ALERT_URL) nothing is
// sent and the ticket is still filed. A failed send is not tried again (relay/alert.ts). Tests: relay/test/rollback-ticket.test.ts.
import { formBody } from './ticket-form.ts';
import * as state from './state.ts';
import * as steps from './update-steps.ts';
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import * as alert from './alert.ts';
import * as files from './store.ts';
import * as tasks from './tasks.ts';
import * as chat from './chat.ts';
import * as ticketsModule from './tickets.ts';

const FILE = state.file('rollback-tickets.json', 'RELAY_ROLLBACK_TICKETS_FILE');
const KEEP = 50;
const RETRY_MS = 10 * 60 * 1000;
const MAX_LOG = 2500;
const recs: Record<string, any> = files.load(FILE, {}, files.isRecordOfRecords);
const failedAt = new Map();
const working = new Set();

function save() {
  const keys = Object.keys(recs);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete recs[k];
  try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Rollback ticket: could not save: ' + e.message); }
}

const tickets = () => ticketsModule;
const short = (sha) => String(sha || '').slice(0, 7);
const pushOf = (ticket, back) => ({ title: ticket + ' Update rolled back', body: 'Open the room: Update went back to ' + short(back.running) + ' after ' + short(back.failed) + ' failed.' });
const keyOf = (channel, failed) => channel + '\n' + failed;

async function broughtIn(dir, back) {
  try { return steps.names(await steps.list(dir, back.running, back.failed)); } catch (e) { return 'not known: ' + oneLine(e.message, 120); }
}

async function filing(dir, back) {
  const log = scrub((back.log || []).join('\n')).split('\n').slice(-40).join('\n').slice(-MAX_LOG);
  const failedRun = [
    'Failed commit: ' + back.failed,
    'PRs it brought in: ' + await broughtIn(dir, back),
    'Why the check failed: ' + oneLine(scrub(back.why), 400),
  ].join('\n');
  const text = formBody({
    'Why': 'An Update took the relay to ' + back.failed + ', the new relay failed its check, and Update went back to ' + back.running + ', the last commit that passed. The room runs old code until main is fixed.\n\n' + failedRun,
    'What to build': 'Fix it on main with a new pull request. Once origin\'s main moves past ' + short(back.failed) + ', the relay tries the new main by itself and puts the folder back on main. It never tries ' + short(back.failed) + ' again by itself.',
    'Acceptance criteria': '- [ ] The relay\'s check passes on the new main.',
    'How to verify': 'Run Update on the fixed main and read that it stays on the new commit.',
    'Blocked by': 'none',
    'Out of scope': 'none',
    'Notes from the session': log ? 'The last lines the relay printed:\n```\n' + log + '\n```' : '',
  });
  return { title: 'Main fails the relay\'s check at ' + short(back.failed), text: scrub(text), priority: 'high', kind: 'bug', triage: true };
}

async function repoOf(dir) {
  const repo = await tasks.mainCheckout(dir);
  return { repo, base: await tasks.defaultBranch(repo) };
}

async function seen(channel, rec, back) {
  await tickets().noteAsRelay(channel, rec.ticket, 'Update went back again from ' + back.failed + ' to ' + back.running + ' at ' + oneLine(back.at, 40) + ', since ' + oneLine(scrub(back.why), 300) + '. This is the same commit, so no new ticket.');
  rec.ats.push(back.at); save();
}

async function stillOpen(channel) {
  const mine = Object.values(recs).filter((r) => r.channel === channel).map((r) => r.ticket);
  const open = (await tickets().listAll(channel)).find((x) => mine.includes(x.id) && x.status !== 'done' && x.status !== 'rejected');
  return open ? open.id : null;
}

async function laterFailure(channel, id, back) {
  await tickets().noteAsRelay(channel, id, 'Update went back again, now from ' + back.failed + ' to ' + back.running + ' at ' + oneLine(back.at, 40) + ', since ' + oneLine(scrub(back.why), 300) + '. Main is still broken, so no new ticket.');
  recs[keyOf(channel, back.failed)] = { channel, failed: back.failed, ticket: id, ats: [back.at], filedAt: new Date().toISOString() };
  save();
}

async function one(channel, dir, back) {
  const key = keyOf(channel, back.failed);
  const rec = recs[key];
  if (rec && rec.ats.includes(back.at)) return;
  if (rec) return seen(channel, rec, back);
  const open = await stillOpen(channel);
  if (open) return laterFailure(channel, open, back);
  const made = Object.assign(await filing(dir, back), await repoOf(dir));
  const [status, out] = await tickets().fileAsRelay(channel, made);
  if (status >= 400) throw new Error('could not file the ticket: ' + oneLine(out.message, 200));
  recs[key] = { channel, failed: back.failed, ticket: out.ticket.id, ats: [back.at], filedAt: new Date().toISOString() };
  const first = !Object.values(recs).some((r) => r.failed === back.failed && r.alerted);
  if (first && !out.duplicate) recs[key].alerted = true;
  save();
  if (out.duplicate) return;
  if (first) { const m = pushOf(out.ticket.id, back); await alert.send(m.body, undefined, { title: m.title, priority: 4 }); }
  chat.announce(channel, 'Update went back to ' + short(back.running) + ' since ' + short(back.failed) + ' failed its check, so the relay filed ' + out.ticket.id + ' in Triage, priority high.');
}

async function look(dir, back) {
  if (!back || !back.failed || !back.at) return;
  await Promise.all(chat.channels().map(async (channel) => {
    const key = keyOf(channel, back.failed) + '\n' + back.at;
    if (working.has(key) || Date.now() - (failedAt.get(key) || 0) < RETRY_MS) return;
    working.add(key);
    try { await one(channel, dir, back); failedAt.delete(key); } catch (e) { failedAt.set(key, Date.now()); console.error('Rollback ticket: ' + e.message); } finally { working.delete(key); }
  }));
}

export { look, pushOf, FILE, RETRY_MS };
