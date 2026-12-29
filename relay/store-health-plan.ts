// The store watch's rule (ticket 1977, part 2 of 1944): when the room's state store is in trouble. A plain function with no side effects
// and no clock of its own, so the tests run it with a time they hand it. relay/store-health.ts gathers the facts and acts.
//
//   planOf({ now, store, queue, lastSaveAt, lastBackupAt, since, canPush, track }) -> { track, items, pushes }
//   store         'files' or 'postgres', the store in use. The backup rule applies only to postgres, the only store that is dumped.
//   queue         the saves that wait to be written (always 0 for the files store). lastSaveAt is when the store last wrote one (ms, or null).
//   lastBackupAt  when the newest good dump was taken (ms), or null when there is none. since is when the relay started: with no dump
//                 at all the backup's age counts from there, so a room that has only just started does not say it at once.
//   backupKnown   false when the backup folder could not be read: the backup rule then says nothing, as it cannot tell an old backup from an unreadable folder.
//   canPush       a push channel is set (relay/alert.ts configured).
//   track         what this returned the last time, kept by the caller: { queueSince, mark, queuePushed, backupPushedAt }.
//   lastTry       the last backup try { ok, error } (relay/backup.ts last), or null. A backup that never worked is one whose lastBackupAt is null and whose lastTry failed: it shows at once, not after 36 hours.
//   tool          { ok, line } from the start check of pg_dump (relay/backup-tools.ts), or null. While ok is false with the Postgres store, one high Needs you item, kind backup-tool, and no store-backup item or push: one cause, one item.
// The backup push repeats each 24 hours while the backup is old or never worked (sent(track, 'backup', now) records it), and stops when the backup is good again.
//
//   ticketTrouble { since, queue, error } or null, from the Jira ticket store (relay/jira-outbox.ts trouble): since is when Jira first failed to answer. After TICKET_MS
//                 (15 minutes) of it, one Needs you item (kind ticket-store, id ticket-store|since) for as long as it holds; 14 minutes 59 seconds is none. No push.
//   mirrorTrouble { since, queue, ticket, error } or null, from the ticket mirror (relay/ticket-mirror.ts trouble): since is when the oldest unsent write was
//                 made. After MIRROR_MS (15 minutes) one Needs you item (kind ticket-mirror, id ticket-mirror|since) for as long as it holds, naming the ticket, the last error and the
//                 count of writes; 14 minutes 59 seconds is none. After MIRROR_PUSH_MS (60 minutes) one push for each time it starts to hold (track.mirrorPushed), when canPush.
// A queue is stuck when saves wait and the store has written none for QUEUE_MS (5 minutes). A save that is written, or an empty queue,
// starts the count again, so a queue that drains never shows. A backup is old when its age is more than BACKUP_MS (36 hours): 36 hours exactly is not.
// Each is one Needs you item (kind store-queue, store-backup) for as long as it holds, and one push for each time it starts to hold.
// pushes is [{ kind, title, line }] for the caller to send; sent(track, kind) records one that took, and one that did not is offered again at the next pass.
import { oneLine } from './clean.ts';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const QUEUE_MS = 5 * MINUTE;
const BACKUP_MS = 36 * HOUR;
const TICKET_MS = 15 * MINUTE;
const MIRROR_MS = 15 * MINUTE;
const MIRROR_PUSH_MS = HOUR;
const PUSH_EVERY_MS = 24 * HOUR;

const when = (at) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const blank = () => ({ queueSince: null, mark: null, queuePushed: false, backupPushedAt: null, mirrorPushed: false });

function planOf(i) {
  const was = { ...blank(), ...(i.track || {}) };
  const track = { ...was };
  const items = [], pushes = [];
  const queue = Math.max(0, Math.floor(Number(i.queue)) || 0);
  const saved = Number.isFinite(i.lastSaveAt) ? i.lastSaveAt : null;

  if (!queue) { track.queueSince = null; track.mark = null; track.queuePushed = false; } else if (track.queueSince === null || track.mark !== saved) {
    track.queueSince = i.now; track.mark = saved; track.queuePushed = false;
  } else if (i.now - track.queueSince >= QUEUE_MS) {
    const minutes = Math.floor((i.now - track.queueSince) / MINUTE);
    const line = oneLine('The ' + i.store + ' store has not written for ' + minutes + ' minutes: ' + queue + (queue === 1 ? ' save waits' : ' saves wait') + ', the last written at ' + (saved === null ? 'no time known' : when(saved)) + '. A restart now loses them. Check the database. See Health on the Metrics page.', 400);
    items.push({ id: 'store-queue|' + track.queueSince, kind: 'store-queue', line });
    if (i.canPush && !track.queuePushed) pushes.push({ kind: 'queue', title: 'saves are not written', line: 'The store holds ' + queue + ' unwritten ' + (queue === 1 ? 'save' : 'saves') + '. Check the database.' });
  }

  const trouble = i.ticketTrouble;
  if (trouble && Number.isFinite(trouble.since) && i.now - trouble.since >= TICKET_MS) {
    const minutes = Math.floor((i.now - trouble.since) / MINUTE);
    const line = oneLine('Jira has not answered for ' + minutes + ' minutes: ' + (trouble.queue ? trouble.queue + (trouble.queue === 1 ? ' write waits' : ' writes wait') + ' and is sent when it is back' : 'no write waits') + ', and the room works from the tickets it last read. The last error: ' + (trouble.error || 'none') + '. See Health on the Metrics page and docs/manual/jira.md.', 400);
    items.push({ id: 'ticket-store|' + trouble.since, kind: 'ticket-store', line });
  }

  const stuck = i.mirrorTrouble;
  if (stuck && Number.isFinite(stuck.since) && i.now - stuck.since >= MIRROR_MS) {
    const minutes = Math.floor((i.now - stuck.since) / MINUTE);
    const line = oneLine('The ticket mirror has sent nothing to Jira for ' + minutes + ' minutes: ' + stuck.queue + (stuck.queue === 1 ? ' write waits' : ' writes wait') + ', the oldest for ticket ' + stuck.ticket + '. The last error: ' + (stuck.error || 'none') + '. See Health on the Metrics page.', 400);
    items.push({ id: 'ticket-mirror|' + stuck.since, kind: 'ticket-mirror', line });
    if (i.canPush && !track.mirrorPushed && i.now - stuck.since >= MIRROR_PUSH_MS) pushes.push({ kind: 'mirror', title: 'ticket mirror is stuck', line: 'The ticket mirror has sent nothing to Jira for ' + minutes + ' minutes. ' + stuck.queue + (stuck.queue === 1 ? ' write waits.' : ' writes wait.') });
  } else if (!stuck) track.mirrorPushed = false;

  const toolBad = i.store === 'postgres' && !!i.tool && i.tool.ok === false && !!i.tool.line;
  const checked = i.store === 'postgres' && i.backupKnown !== false && !toolBad;
  const neverWorked = checked && !Number.isFinite(i.lastBackupAt) && !!i.lastTry && i.lastTry.ok === false;
  const backupAge = checked ? i.now - (Number.isFinite(i.lastBackupAt) ? i.lastBackupAt : i.since) : 0;
  if (toolBad) items.push({ id: 'backup-tool', kind: 'backup-tool', line: oneLine(i.tool.line + ' See Health on the Metrics page and docs/postgres.md.', 400) });
  if (checked && (backupAge > BACKUP_MS || neverWorked)) {
    const hours = Math.floor(backupAge / HOUR);
    const state = Number.isFinite(i.lastBackupAt) ? 'taken at ' + when(i.lastBackupAt) + ', over ' + hours + ' hours ago' : neverWorked ? 'never taken, and the last try failed' : 'never taken since the relay started, over ' + hours + ' hours ago';
    const line = oneLine('The last database backup was ' + state + '. The daily backup is failing. See Health on the Metrics page and docs/postgres.md.', 400);
    items.push({ id: 'store-backup|' + (Number.isFinite(i.lastBackupAt) ? i.lastBackupAt : 'none'), kind: 'store-backup', line });
    const quiet = track.backupPushedAt !== null && i.now - track.backupPushedAt < PUSH_EVERY_MS;
    if (i.canPush && !quiet) pushes.push({ kind: 'backup', title: 'database backup is old', line: Number.isFinite(i.lastBackupAt) ? 'No good database backup for ' + hours + ' hours. Check the backup.' : 'No database backup has ever worked. Check the backup.' });
  } else track.backupPushedAt = null;

  return { track, items, pushes };
}

const sent = (track, kind, now = Date.now()) => ({ ...track, ...(kind === 'queue' ? { queuePushed: true } : kind === 'mirror' ? { mirrorPushed: true } : { backupPushedAt: now }) });

export { planOf, sent, blank, QUEUE_MS, BACKUP_MS, TICKET_MS, MIRROR_MS, MIRROR_PUSH_MS, PUSH_EVERY_MS };
