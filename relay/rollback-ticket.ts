// What the relay does when an Update went back to the last good commit (relay/rollback.ts). The first rollback on a commit files nothing: Update tries the commit once more (relay/update-steps.ts, TRIES). At the second rollback on the same commit, the
// limit, it files one ticket, kind jam, priority high, Ready, not Triage, so Autopilot starts it first by board order: it names the
// failed commit, the PRs it brought in, why the check failed and the last lines the failed relay printed, with keys and tokens taken out
// (relay/scrub.ts). A later rollback on that commit, or on a later commit while the ticket of an earlier failure is still open (main is
// still broken), adds a note to that ticket and files nothing. look is called by whatever sees
// a rollback (relay/update.ts, relay/relay-behind.ts), may be called again and again, and does each thing once: the
// records are kept in RELAY_ROLLBACK_TICKETS_FILE (rollback-tickets.json in the state folder), the newest 50, one per
// room and failed commit, with the time of each rollback it has seen. A ticket the store refuses is tried again after
// RETRY_MS. When it files a ticket it also sends one push through relay/alert.ts, once per failed commit across all channels: the room runs
// old code, the PR that broke it and the error in one line, no key or token; the record keeps alerted, so a restart or another channel sends no
// new one. With no push channel set (NTFY_TOPIC or RELAY_ALERT_URL) nothing is
// sent and the ticket is still filed. A failed send is not tried again (relay/alert.ts). idsOf(channel) gives the ids it filed, which Autopilot starts outside the tickets at once limit (relay/rollback-first-plan.ts). Tests: relay/test/rollback-ticket.test.ts, relay/test/update-limit.test.ts.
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
const quiet = new Set();

function save() {
  const keys = Object.keys(recs);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete recs[k];
  try { files.save(FILE, recs, { compact: true }); } catch (e) { console.error('Rollback ticket: could not save: ' + e.message); }
}

const tickets = () => ticketsModule;
const short = (sha) => String(sha || '').slice(0, 7);
const pushOf = (ticket, back, pr?) => ({ title: ticket + ' Room runs old code', body: 'Open the room: it runs old code, since ' + (pr ? 'PR ' + pr : short(back.failed)) + ' stops the relay at start: ' + oneLine(scrub(back.why), 60) });
const keyOf = (channel, failed) => channel + '\n' + failed;

async function broughtIn(dir, back) {
  try { return steps.names(await steps.list(dir, back.running, back.failed)); } catch (e) { return 'not known: ' + oneLine(e.message, 120); }
}
async function prOf(dir, back) {
  try { return (await steps.list(dir, back.running, back.failed)).map((x) => x.pr).filter(Boolean).pop() || null; } catch (e) { return null; }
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
    'What to build': 'Fix it on main with a new pull request. The relay tried ' + short(back.failed) + ' ' + steps.TRIES + ' times and does not try it again. Once origin\'s main has a newer commit that changes a relay file, the relay takes the new main by itself, past the merges between, and puts the folder back on main.',
    'Acceptance criteria': '- [ ] The relay\'s check passes on the new main.',
    'How to verify': 'Run Update on the fixed main and read that it stays on the new commit.',
    'Blocked by': 'none',
    'Out of scope': 'none',
    'Notes from the session': log ? 'The last lines the relay printed:\n```\n' + log + '\n```' : '',
  });
  return { title: 'Main fails the relay\'s check at ' + short(back.failed), text: scrub(text), priority: 'high', kind: 'jam' };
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
  if (quiet.has(key + '\n' + back.at)) return;
  const open = await stillOpen(channel);
  if (open) return laterFailure(channel, open, back);
  if (back.tries < steps.TRIES) { quiet.add(key + '\n' + back.at); return; }
  const made = Object.assign(await filing(dir, back), await repoOf(dir));
  const [status, out] = await tickets().fileAsRelay(channel, made);
  if (status >= 400) throw new Error('could not file the ticket: ' + oneLine(out.message, 200));
  recs[key] = { channel, failed: back.failed, ticket: out.ticket.id, ats: [back.at], filedAt: new Date().toISOString() };
  const first = !Object.values(recs).some((r) => r.failed === back.failed && r.alerted);
  if (first && !out.duplicate) recs[key].alerted = true;
  save();
  if (out.duplicate) return;
  if (first) { const m = pushOf(out.ticket.id, back, await prOf(dir, back)); await alert.send(m.body, undefined, { title: m.title, priority: 5 }); }
  chat.announce(channel, 'Update went back to ' + short(back.running) + ' since ' + short(back.failed) + ' failed its check ' + steps.TRIES + ' times, so the relay filed ' + out.ticket.id + ' (jam, priority high) and stopped trying it.');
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

const idsOf = (channel) => new Set(Object.values(recs).filter((r) => r.channel === channel).map((r) => r.ticket));

export { look, pushOf, idsOf, FILE, RETRY_MS };
