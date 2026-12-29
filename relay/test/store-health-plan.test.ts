// The store watch's rule (relay/store-health-plan.ts) on a fake clock: a stuck queue and an old backup each give one item and one
// push, and a queue that drains or a backup of 35 hours give none.
import { createRequire } from 'node:module';
import test from 'node:test';
const require = createRequire(import.meta.url);
const assert = require('node:assert');
const { planOf, sent, QUEUE_MS, BACKUP_MS, TICKET_MS } = require('../store-health-plan.ts');

const MIN = 60000, HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 11, 28, 8, 0);
const base = (o?) => Object.assign({ now: T0, store: 'postgres', queue: 0, lastSaveAt: T0, lastBackupAt: T0 - HOUR, since: T0 - 100 * HOUR, canPush: true, track: null }, o);

function run(steps, first?) {
  const all = [];
  let track = null, items = [], pushes = [];
  for (const s of steps) {
    const p = planOf(base({ ...(first || {}), ...s, track }));
    track = p.track; items = p.items; pushes = p.pushes;
    for (const x of p.pushes) { all.push(x); track = sent(track, x.kind); }
  }
  return { track, items, pushes, all };
}

test('a queue that does not drain for 5 minutes shows one item and sends one push; one that drains does neither', () => {
  const stuck = run([0, 1, 2, 3, 4, 5, 6, 7].map((m) => ({ now: T0 + m * MIN, queue: 3 })));
  assert.strictEqual(stuck.items.length, 1);
  assert.strictEqual(stuck.items[0].kind, 'store-queue');
  assert.strictEqual(stuck.all.length, 1, 'one push, not one for each pass');
  assert.match(stuck.all[0].line, /3 unwritten saves/);
  const early = run([0, 4].map((m) => ({ now: T0 + m * MIN, queue: 3 })));
  assert.deepStrictEqual(early.items, []);
  assert.strictEqual(early.all.length, 0);
  assert.strictEqual(QUEUE_MS, 5 * MIN);
  const drains = run([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((m) => ({ now: T0 + m * MIN, queue: m % 2 ? 2 : 1, lastSaveAt: T0 + m * MIN })));
  assert.deepStrictEqual(drains.items, []);
  assert.strictEqual(drains.all.length, 0);
  const empties = run([0, 6, 12].map((m) => ({ now: T0 + m * MIN, queue: m === 6 ? 0 : 2 })));
  assert.deepStrictEqual(empties.items, []);
});

test('an item clears when the queue empties, and a later stuck queue pushes again', () => {
  const steps = [0, 5, 6, 7, 8, 9, 15].map((m) => ({ now: T0 + m * MIN, queue: m === 7 ? 0 : 2 }));
  const r = run(steps.slice(0, 3));
  assert.strictEqual(r.items.length, 1);
  const cleared = run(steps.slice(0, 4));
  assert.deepStrictEqual(cleared.items, []);
  const again = run(steps);
  assert.strictEqual(again.all.length, 2);
});

test('a push that did not take is offered again, and no push without a channel', () => {
  let track = null;
  const at = (m, o?) => planOf(base({ now: T0 + m * MIN, queue: 1, track, ...o }));
  track = at(0).track;
  const first = at(6); track = first.track;
  assert.strictEqual(first.pushes.length, 1);
  assert.strictEqual(at(7).pushes.length, 1, 'not sent, so offered again');
  assert.strictEqual(at(7, { canPush: false }).pushes.length, 0);
  assert.strictEqual(at(7, { canPush: false }).items.length, 1, 'the item shows without a channel');
});

test('a backup older than 36 hours shows one item and one push; 35 hours does not', () => {
  const old = run([{ now: T0, lastBackupAt: T0 - 37 * HOUR }, { now: T0 + MIN, lastBackupAt: T0 - 37 * HOUR }]);
  assert.strictEqual(old.items.length, 1);
  assert.strictEqual(old.items[0].kind, 'store-backup');
  assert.strictEqual(old.all.length, 1);
  const fine = run([{ now: T0, lastBackupAt: T0 - 35 * HOUR }, { now: T0 + MIN, lastBackupAt: T0 - 35 * HOUR }]);
  assert.deepStrictEqual(fine.items, []);
  assert.strictEqual(fine.all.length, 0);
  assert.strictEqual(planOf(base({ lastBackupAt: T0 - BACKUP_MS })).items.length, 0, '36 hours exactly is not old');
  assert.strictEqual(planOf(base({ lastBackupAt: T0 - BACKUP_MS - 1 })).items.length, 1);
});

test('the files store has no backup rule, and no dump at all counts from the relay start', () => {
  assert.deepStrictEqual(planOf(base({ store: 'files', lastBackupAt: null, since: T0 - 100 * HOUR })).items, []);
  assert.strictEqual(planOf(base({ lastBackupAt: null, since: T0 - 100 * HOUR })).items.length, 1);
  assert.deepStrictEqual(planOf(base({ lastBackupAt: null, since: T0 - HOUR })).items, []);
});

test('the words of each item and push are exact, with the singular and the plural', () => {
  const at = (o) => planOf(base(o));
  const q = (n, saved) => run([{ now: T0, queue: n, lastSaveAt: saved }, { now: T0 + 6 * MIN, queue: n, lastSaveAt: saved }]);
  assert.strictEqual(q(1, T0 - HOUR).items[0].line, 'The postgres store has not written for 6 minutes: 1 save waits, the last written at 2026-12-28 07:00 UTC. A restart now loses them. Check the database. See Health on the Metrics page.');
  assert.strictEqual(q(2, null).items[0].line, 'The postgres store has not written for 6 minutes: 2 saves wait, the last written at no time known. A restart now loses them. Check the database. See Health on the Metrics page.');
  assert.strictEqual(q(1, T0 - HOUR).all[0].line, 'The store holds 1 unwritten save. Check the database.');
  assert.strictEqual(q(1, T0 - HOUR).items[0].id, 'store-queue|' + T0);
  const old = at({ lastBackupAt: T0 - 40 * HOUR });
  assert.strictEqual(old.items[0].line, 'The last database backup was taken at 2026-12-26 16:00 UTC, over 40 hours ago. The daily backup is failing. See Health on the Metrics page and docs/postgres.md.');
  assert.strictEqual(old.items[0].id, 'store-backup|' + (T0 - 40 * HOUR));
  assert.strictEqual(old.pushes[0].line, 'No good database backup for 40 hours. Check the backup.');
  const none = at({ lastBackupAt: null, since: T0 - 50 * HOUR });
  assert.strictEqual(none.items[0].line, 'The last database backup was never taken since the relay started, over 50 hours ago. The daily backup is failing. See Health on the Metrics page and docs/postgres.md.');
  assert.strictEqual(none.items[0].id, 'store-backup|none');
});

test('a backup that comes back and goes old again pushes again; a good one in between forgets the push', () => {
  let p = planOf(base({ lastBackupAt: T0 - 40 * HOUR }));
  p = planOf(base({ lastBackupAt: T0 - 40 * HOUR, track: sent(p.track, 'backup') }));
  assert.strictEqual(p.pushes.length, 0, 'sent once');
  p = planOf(base({ lastBackupAt: T0 - HOUR, track: p.track }));
  assert.strictEqual(p.track.backupPushedAt, null);
  assert.strictEqual(planOf(base({ lastBackupAt: T0 - 40 * HOUR, track: p.track })).pushes.length, 1);
  assert.strictEqual(planOf(base({ store: 'files', lastBackupAt: T0 - 40 * HOUR, track: { backupPushedAt: T0 } })).track.backupPushedAt, null);
});

test('5 minutes exactly is stuck, and a second short of it is not', () => {
  const first = planOf(base({ queue: 1 }));
  assert.strictEqual(planOf(base({ now: T0 + QUEUE_MS - 1000, queue: 1, track: first.track })).items.length, 0);
  assert.strictEqual(planOf(base({ now: T0 + QUEUE_MS, queue: 1, track: first.track })).items.length, 1);
  const emptied = planOf(base({ now: T0 + 1, queue: 0, track: first.track }));
  assert.deepStrictEqual(emptied.track, { queueSince: null, mark: null, queuePushed: false, backupPushedAt: null, mirrorPushed: false });
});

test('an unreadable backup folder says nothing about the backup, where an old one does', () => {
  assert.strictEqual(planOf(base({ lastBackupAt: null, since: T0 - 100 * HOUR, backupKnown: false })).items.length, 0);
  assert.strictEqual(planOf(base({ lastBackupAt: null, since: T0 - 100 * HOUR, backupKnown: true })).items.length, 1);
});

test('a save that is written starts the count again and the push with it; a save time that is not a number counts as none', () => {
  let p = planOf(base({ queue: 2, lastSaveAt: T0 }));
  p = planOf(base({ now: T0 + 6 * MIN, queue: 2, lastSaveAt: T0, track: p.track }));
  p = planOf(base({ now: T0 + 7 * MIN, queue: 2, lastSaveAt: T0, track: sent(p.track, 'queue') }));
  assert.strictEqual(p.track.queuePushed, true);
  p = planOf(base({ now: T0 + 8 * MIN, queue: 2, lastSaveAt: T0 + 8 * MIN, track: p.track }));
  assert.strictEqual(p.track.queuePushed, false);
  assert.strictEqual(p.track.queueSince, T0 + 8 * MIN);
  assert.strictEqual(p.items.length, 0);
  let q = planOf(base({ queue: 1, lastSaveAt: undefined }));
  q = planOf(base({ now: T0 + 6 * MIN, queue: 1, lastSaveAt: undefined, track: q.track }));
  assert.match(q.items[0].line, /the last written at no time known/);
  const emptied = planOf(base({ now: T0 + 9 * MIN, queue: 0, track: sent(p.track, 'queue') }));
  assert.strictEqual(emptied.track.queuePushed, false);
});

test('Jira that has not answered for 14 minutes 59 seconds gives no item, 15 minutes gives one with a stable id, and no trouble gives none', () => {
  const plan = planOf;
  const since = Date.UTC(2026, 11, 28, 8, 0);
  const at = (now, trouble) => plan({ now, store: 'files', queue: 0, lastSaveAt: null, since, canPush: true, track: null, ticketTrouble: trouble });
  const trouble = { since, queue: 2, error: 'Jira did not answer GET /myself' };
  assert.deepStrictEqual(at(since + TICKET_MS - 1000, trouble).items, []);
  const one = at(since + TICKET_MS, trouble);
  assert.strictEqual(one.items.length, 1);
  assert.deepStrictEqual([one.items[0].kind, one.items[0].id], ['ticket-store', 'ticket-store|' + since]);
  assert.match(one.items[0].line, /2 writes wait/);
  assert.strictEqual(one.pushes.length, 0);
  assert.strictEqual(at(since + 3 * TICKET_MS, trouble).items[0].id, one.items[0].id);
  assert.deepStrictEqual(at(since + 3 * TICKET_MS, null).items, []);
});

test('an old backup pushes once a day while it holds, and a backup that never worked shows at once', () => {
  const day = (h: number) => planOf(base({ now: T0 + h * HOUR, lastBackupAt: T0 - 37 * HOUR, track: null }));
  let track = null;
  const pushesAt = [];
  for (const h of [0, 1, 12, 23, 24, 25, 47, 48]) {
    const p = planOf(base({ now: T0 + h * HOUR, lastBackupAt: T0 - 37 * HOUR, track }));
    track = p.track;
    for (const x of p.pushes) { pushesAt.push(h); track = sent(track, x.kind, T0 + h * HOUR); }
  }
  assert.deepStrictEqual(pushesAt, [0, 24, 48]);
  assert.strictEqual(day(0).items.length, 1);
  const never = planOf(base({ lastBackupAt: null, since: T0 - HOUR, lastTry: { ok: false, error: 'pg_dump stopped with code 1' } }));
  assert.strictEqual(never.items.length, 1);
  assert.strictEqual(never.pushes.length, 1);
  const fresh = planOf(base({ lastBackupAt: null, since: T0 - HOUR, lastTry: null }));
  assert.deepStrictEqual(fresh.items, []);
});

test('a backup program that cannot run is one high item that does not need a push', () => {
  const p = planOf(base({ tool: { ok: false, line: 'No database backup can be made: pg_dump is missing.' } }));
  assert.strictEqual(p.items.length, 1);
  assert.strictEqual(p.items[0].kind, 'backup-tool');
  assert.deepStrictEqual(planOf(base({ tool: { ok: true, line: null } })).items, []);
  assert.deepStrictEqual(planOf(base({ tool: { ok: false, line: 'x' }, store: 'files' })).items, []);
});

test('a failing pg_dump check is the one item: no store-backup item or push beside it', () => {
  const p = planOf(base({ lastBackupAt: null, lastTry: { ok: false, error: 'x' }, tool: { ok: false, line: 'No database backup can be made: pg_dump is missing.' } }));
  assert.deepStrictEqual(p.items.map((x) => x.kind), ['backup-tool']);
  assert.strictEqual(p.pushes.length, 0);
});

test('ticket mirror: the oldest unsent write older than 15 minutes is one Needs you item, 14 minutes is none, and the push comes at 60 minutes, once', () => {
  const at = Date.UTC(2026, 11, 29, 0, 0, 0);
  const trouble = { since: at, queue: 380, ticket: '1963', error: 'Issue B58-5 has a property this relay\'s key did not sign' };
  const run = (minutes, track?) => planOf({ now: at + minutes * 60000, store: 'files', queue: 0, lastSaveAt: null, since: at, canPush: true, track, mirrorTrouble: trouble });
  assert.deepStrictEqual(run(14).items, []);
  assert.deepStrictEqual(run(14).pushes, []);
  const sixteen = run(16);
  assert.strictEqual(sixteen.items.length, 1);
  assert.strictEqual(sixteen.items[0].kind, 'ticket-mirror');
  assert.match(sixteen.items[0].line, /16 minutes: 380 writes wait.*ticket 1963.*did not sign/);
  assert.deepStrictEqual(sixteen.pushes, []);
  const hour = run(61);
  assert.deepStrictEqual(hour.pushes.map((p) => p.kind), ['mirror']);
  assert.deepStrictEqual(run(62, sent(hour.track, 'mirror')).pushes, [], 'one push for each time it starts to hold');
  assert.deepStrictEqual(planOf({ now: at + 62 * 60000, store: 'files', queue: 0, lastSaveAt: null, since: at, canPush: true, track: sent(hour.track, 'mirror'), mirrorTrouble: null }).track.mirrorPushed, false);
});
