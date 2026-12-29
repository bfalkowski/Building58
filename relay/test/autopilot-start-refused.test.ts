// A start the room refuses (relay/autopilot-plan.ts startRefusal, offItem). A refusal about the ticket alone (it waits for another ticket, is no longer Ready, already has a task, has no repo
// or base) is skipped: Autopilot takes the next ticket and stays on. A refusal from the room (the Dev could not be made) is a fault: Autopilot turns off, with one Needs you item and a push at once.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { startRefusal, offItem, nextTicket } from '../autopilot-plan.ts';
import { rowOf, ROWS } from '../needs-alert-rules.ts';
import { planOf } from '../needs-alert-plan.ts';
import { severityOf } from '../needs-you-plan.ts';
import { listOf } from '../needs-you-plan.ts';

const ready = (id, extra?) => Object.assign({ id, title: id, status: 'ready', repo: '/r', approvedAt: 1.7e12, approvedBy: 'you', priority: 'normal', blockedBy: [] }, extra);

test('a start refused for a blocker, a move, a task or a missing repo is skipped; a refusal from the room turns Autopilot off', () => {
  for (const error of ['blocked', 'started', 'not_ready', 'container', 'no_repo', 'bad_id', 'no_base']) assert.strictEqual(startRefusal(409, { error, message: 'Waiting for 2335.' }).act, 'skip', error);
  for (const error of ['git', 'start_check', 'spawn_failed', undefined]) assert.strictEqual(startRefusal(500, { error, message: 'No.' }).act, 'off', String(error));
  assert.strictEqual(startRefusal(200, { ok: true }).act, 'start');
});

test('the race: the blocker is set after the pick, the refusal skips that ticket and the next one is picked', () => {
  const a = ready('2338', { priority: 'high' }), b = ready('2339');
  const first = nextTicket([a, b], () => false, null);
  assert.strictEqual(first.id, '2338');
  const blocked = [{ ...a, blockedBy: ['2335'] }, b, ready('2335', { status: 'started' })];
  const refusal = startRefusal(409, { error: 'blocked', message: 'Waiting for 2335.' });
  assert.strictEqual(refusal.act, 'skip');
  assert.strictEqual(nextTicket([a, b], (t) => t.id === first.id, null).id, '2339', 'with the refused ticket skipped');
  assert.strictEqual(nextTicket(blocked, () => false, null).id, '2339', 'and on the next look, with the blocker saved');
});

test('a fault turns Autopilot off with one Needs you item, high, and a push at once; a skip makes none', () => {
  const item = offItem('2338', { error: 'git', message: 'Git could not read the branch of /r.' }, 1);
  assert.strictEqual(item.kind, 'autopilot-off');
  assert.match(item.line, /Git could not read the branch/);
  assert.match(item.line, /2338/);
  assert.strictEqual(severityOf('autopilot-off'), 'high');
  const shown = listOf({ autopilotOff: [item] }).filter((i) => i.kind === 'autopilot-off');
  assert.strictEqual(shown.length, 1);
  const i = { id: shown[0].id, kind: 'autopilot-off', severity: 'high', line: shown[0].line };
  assert.strictEqual(rowOf(i).id, 'autopilot-off');
  const first = planOf({ items: [i], track: {}, now: 5000, waitMs: 0, leased: false });
  assert.strictEqual(first.send.length, 1, 'pushed with the wait at 0');
  assert.strictEqual(planOf({ items: [{ ...i, kind: 'merge', severity: 'normal' }], track: {}, now: 5000, waitMs: 0, leased: false }).send.length, 0, 'a normal item with the wait at 0 is not');
  assert.strictEqual(ROWS.filter((r) => r.wait === 'now').length, 1);
});

test('an autopilot-off push the webhook does not take is tried again after 5 minutes, not at the next look, and one it takes is not sent twice', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-refused-'));
  Object.assign(process.env, { RELAY_STATE_DIR: home, RELAY_SETTINGS_FILE: path.join(home, 'settings.json'), RELAY_NEEDS_ALERT_FILE: path.join(home, 'needs-alert.json') });
  const { sweep } = await import('../needs-alert.ts');
  const items = () => [{ id: 'autopilot-off|2338|1', kind: 'autopilot-off', severity: 'high', line: 'l' }];
  const sent = [];
  const refuse = async (body, title) => { sent.push(title); return false; };
  const take = async (body, title) => { sent.push(title); return true; };
  await sweep(1e12, refuse, () => ['c1'], items);
  await sweep(1e12 + 60000, refuse, () => ['c1'], items);
  assert.strictEqual(sent.length, 1, 'no second try within 5 minutes');
  await sweep(1e12 + 6 * 60000, take, () => ['c1'], items);
  assert.strictEqual(sent.length, 2, 'tried again after 5 minutes');
  await sweep(1e12 + 20 * 60000, take, () => ['c1'], items);
  assert.strictEqual(sent.length, 2, 'taken once, never again');
  fs.rmSync(home, { recursive: true, force: true });
});
