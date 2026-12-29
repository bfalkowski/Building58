// The quiet room: the rule that tells the person when the room has stopped with work left. A plain function with no side
// effects and no clock of its own, so the tests run it with a time they hand it. relay/quiet-room.ts gathers the facts and acts.
//
//   planOf({ now, on, paused, limitReached, ready, prs, held, building, activeAt, mergedAt, quietMs, idle, track, canPush })
//     -> { kind, track, tryFix, item, push, jam }
//   on            Autopilot is on for the channel. paused is the room's pause. limitReached is the merge limit of the day.
//   ready         ids of Ready tickets Autopilot may start (a person approved them). prs is [{ ticket, pr }], the open tasks with a PR.
//   held          [{ id, why }]: tickets in Triage or Ready that cannot start (relay/autopilot-plan.ts waitsWhy gives why). building is true while a task is being built.
//   activeAt      when a session was last in a turn, mergedAt when a PR last merged (ms, 0 when never).
//   quietMs       the wait in Settings (quietRoomMinutes, 30). 0 turns the rule off.
//   idle          Autopilot's own idle line, the reason it gives. track is what this returns, kept by the caller for the channel.
//   canPush       a push channel is set (NTFY_TOPIC or RELAY_ALERT_URL, relay/alert.ts configured). Without one, nothing is sent and nothing is counted as sent.
//
// The cases are rows of the rule table (relay/quiet-room-rules.ts, ticket 1941 part 7): the answer names its row.
// kind is 'off' (Autopilot is off or paused, the merge limit is reached, or the rule is off), 'busy' (something moved inside quietMs),
// 'nothing' (quiet, and there is no approved work, no open PR and no held ticket: Autopilot has nothing it may start) or 'quiet'.
// period is { since, from, work } for a quiet room (the metrics keep it, 'from' is its first quiet minute, work is false for 'nothing'), else null.
// Held tickets are left work too. With no approved Ready ticket and no open PR, but held tickets and no task building, the room is
// a fault: the one item (kind quiet-room, high) comes after HELD_ITEM_MS (15 minutes, or quietMs when that is shorter), lists each held ticket
// with its cause, and the push and the jam come after quietMs (30 by default). A task being built keeps the room busy.
// A quiet period is what has gone quiet since one last-moved time. It is kept in track as { since, passes, pushes, nextPushAt, jammed },
// and any other kind forgets it, so work that moves again ends the period and the item goes.
//   First pass of a period: tryFix is true, so the caller runs the fixes the relay already knows (the mechanic's rows) for the idle reason.
//   Second pass, still quiet: item is the one Needs you item, the jam is logged once (kind other, "quiet-room: " and the reason),
//   and push is the one message. Another push comes 6 hours after the last one that went out (sent), and 5 minutes after one the
//   webhook did not take (retry). The kind 'nothing' gives only its item, and no push and no jam.
import { oneLine } from './clean.ts';
import { rowOf, waitOf, HELD_ITEM_MS } from './quiet-room-rules.ts';

const PUSH_EVERY_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const PASSES = 2;

const when = (at) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

function waitingOf(ready, prs) {
  const out = [];
  for (const p of prs || []) out.push((p.ticket || 'a task') + ' (PR ' + p.pr + ')');
  for (const id of ready || []) out.push(id + ' (Ready)');
  return out;
}

function lineOf(since, idle, ready, prs) {
  const waits = waitingOf(ready, prs);
  return oneLine('The room is quiet since ' + when(since) + '. Autopilot says: ' + (oneLine(idle, 200) || 'nothing') + '. Waiting: ' + (waits.slice(0, 5).join(', ') || 'nothing') + (waits.length > 5 ? ' and ' + (waits.length - 5) + ' more' : '') + '.', 600);
}

function heldLine(since, held) {
  const parts = held.slice(0, 5).map((h) => h.id + ' (' + oneLine(h.why, 80) + ')');
  return oneLine('The room is quiet since ' + when(since) + ' with no ticket it may start. Held: ' + parts.join(', ') + (held.length > 5 ? ' and ' + (held.length - 5) + ' more' : '') + '.', 600);
}

function heldOf(all, hasTask, only, waitsWhy, allowed) {
  return all.filter((t) => ['triage', 'ready'].includes(t.status) && !hasTask(t) && allowed(t, only)).map((t) => ({ id: String(t.id), why: waitsWhy(t, all) })).filter((h) => h.why);
}

function heldPlan(i, since, row) {
  const held = i.held || [];
  const itemMs = waitOf(row, i);
  const was = i.track && i.track.since === since ? i.track : { since, passes: 0, pushes: 0, nextPushAt: 0, jammed: false };
  const track = { ...was, passes: was.passes + 1 };
  const period = { since, from: since + itemMs, work: true };
  const line = heldLine(since, held);
  const item = { id: 'quiet-room|' + since, kind: 'quiet-room', line };
  if (i.now - since < i.quietMs) return { row: row.id, kind: 'quiet', track, tryFix: track.passes < PASSES, item, push: null, jam: null, period };
  const push = i.canPush && i.now >= track.nextPushAt ? { line, n: track.pushes + 1, ticket: held[0].id } : null;
  const jam = track.jammed ? null : { fix: oneLine('quiet-room: ' + held.length + ' held ticket' + (held.length === 1 ? '' : 's') + ', none can start', 200), since };
  track.jammed = true;
  return { row: row.id, kind: 'quiet', track, tryFix: false, item, push, jam, period };
}

function nothingPlan(i, since, row) {
  const none = { track: null, tryFix: false, push: null, jam: null };
  return { row: row.id, kind: 'nothing', ...none, period: { since, from: since + waitOf(row, i), work: false }, item: { id: 'nothing-to-start', kind: 'nothing-to-start', line: 'Autopilot has nothing it may start: no approved ticket in Ready and no open task with a PR, and nothing has moved since ' + when(since) + '. Approve a ticket, or ask the PM to.' } };
}

function workPlan(i, since, row) {
  const ready = i.ready || [], prs = i.prs || [];
  const was = i.track && i.track.since === since ? i.track : { since, passes: 0, pushes: 0, nextPushAt: 0, jammed: false };
  const track = { ...was, passes: was.passes + 1 };
  const period = { since, from: since + waitOf(row, i), work: true };
  if (track.passes < PASSES) return { row: row.id, kind: 'quiet', track, tryFix: true, item: null, push: null, jam: null, period };
  const line = lineOf(since, i.idle, ready, prs);
  const push = i.canPush && i.now >= track.nextPushAt ? { line, n: track.pushes + 1, ticket: (prs[0] && prs[0].ticket) || ready[0] || null } : null;
  const jam = track.jammed ? null : { fix: oneLine('quiet-room: ' + (oneLine(i.idle, 150) || 'no reason given'), 200), since };
  track.jammed = true;
  return { row: row.id, kind: 'quiet', track, tryFix: false, item: { id: 'quiet-room|' + since, kind: 'quiet-room', line }, push, jam, period };
}

const PLANS = { 'held-tickets': heldPlan, 'quiet-work': workPlan, 'nothing-to-start': nothingPlan };

function planOf(i) {
  const none = { row: null, track: null, tryFix: false, item: null, push: null, jam: null, period: null };
  if (!(i.quietMs > 0) || !i.on || i.paused || i.limitReached) return { kind: 'off', ...none };
  const since = Math.max(i.activeAt || 0, i.mergedAt || 0);
  const row = rowOf(i, since);
  if (!row) return { kind: 'busy', ...none };
  return PLANS[row.id](i, since, row);
}

const sent = (track, now) => ({ ...track, pushes: track.pushes + 1, nextPushAt: now + PUSH_EVERY_MS });
const retry = (track, now) => ({ ...track, nextPushAt: now + RETRY_MS });

export { heldOf, planOf, sent, retry, lineOf, PUSH_EVERY_MS, RETRY_MS, PASSES, HELD_ITEM_MS };
