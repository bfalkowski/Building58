// The live deps of relay/moves-outcome.ts (merged, measures, listAll, note, announce) against the real
// relay/metrics.ts, relay/tickets.ts and relay/chat.ts, in a child relay process with its own state folder, so a wrong
// argument or a wrong name in them fails here. The posting loop itself is tested in relay/test/moves-outcome.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'node:child_process';

const DAY = 86400000;
const PR = 'https://github.com/o/r/pull/1';

function run(script, now) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'moves-live-')));
  const at = (days) => new Date(now - days * DAY).toISOString();
  const task = { id: 'a1b2c3', ticket: '1', title: 'T', brief: 'B', state: 'done', pr: PR, createdAt: at(20), history: [{ at: at(20), type: 'created' }, { at: at(15), type: 'merged', pr: PR }, { at: at(15), type: 'moved', to: 'done', by: 'Autopilot' }] };
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ room: [task] }));
  const env = Object.assign({}, process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_STORE: '' });
  for (const k of Object.keys(env)) if (k.startsWith('ROOM_SESSION_')) delete env[k];
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8', cwd: path.join(import.meta.dirname, '..') });
  assert.strictEqual(child.status, 0, child.stderr);
  return JSON.parse(child.stdout.trim().split('\n').pop());
}

test('the live deps pass the right arguments to the metrics, the tickets and the chat', () => {
  const now = Date.parse('2026-12-20T12:00:00.000Z');
  const got = run(`
    const o = await import('./moves-outcome.ts');
    const tickets = await import('./tickets.ts');
    const chat = await import('./chat.ts');
    const { live } = o;
    const filed = await tickets.fileAsRelay('room', { title: 'Has a Moves line', text: 'Moves: Tickets merged', priority: 'normal', kind: 'feature', repo: null, base: null, triage: true });
    const id = filed[1] && filed[1].ticket ? filed[1].ticket.id : filed.id;
    const merged = live.merged('room', ${now});
    const measures = live.measures('room', ${now});
    const listed = await live.listAll('room');
    const noted = await live.note('room', id, 'The outcome note.');
    const made = await live.file('room', { title: 'Ticket 1 did not move "Tickets merged"', text: 'It tried a thing.', repo: null, base: null });
    const again = (await live.listAll('room')).find((t) => t.id === made);
    let full = null;
    for (let i = 0; i < 100; i++) await tickets.fileAsRelay('room', { title: 'Filler ' + i, text: 'x', priority: 'normal', kind: 'feature', repo: null, base: null, triage: true });
    try { await live.file('room', { title: 'Ticket 2 did not move "Tickets merged"', text: 'y', repo: null, base: null }); } catch (e) { full = e.message; }
    const missing = await live.note('room', 'nope', 'Nobody reads this.');
    live.announce('room', 'The outcome line.', id);
    const posts = (chat.roomOf('room', 'office') || { posts: [] }).posts.map((p) => p.text);
    const after = await live.listAll('room');
    process.stdout.write(JSON.stringify({ full, made, madeStatus: again && again.status, madeTitle: again && again.title, id, merged, measureKeys: measures.map((m) => m.key), listed: listed.map((t) => t.id), missing, posts, notes: (after.find((t) => t.id === id).notes || []).map((n) => n.text) }));
  `, now);
  assert.deepStrictEqual(got.merged.map((x) => x.ticket), ['1'], 'the merged task of the channel is found, 15 days back');
  assert.ok(Math.abs(got.merged[0].at - (now - 15 * DAY)) < 1000);
  assert.ok(got.measureKeys.includes('roundsPerPr') && got.measureKeys.includes('merged'), 'the Improving tiles come back');
  assert.ok(got.listed.includes(got.id), 'listAll reads the ticket store of the channel');
  assert.ok(got.made && got.madeStatus === 'triage', 'the filed ticket waits in Triage, not Ready');
  assert.match(got.full, /could not file/, 'a full Triage refuses the filing, so the run keeps it for the next read');
  assert.match(got.madeTitle, /did not move/);
  assert.strictEqual(got.missing, null, 'a note on a ticket that is not there is refused, not thrown');
  assert.ok(got.posts.includes('The outcome line.'), 'the line reaches #office');
  assert.deepStrictEqual(got.notes, ['The outcome note.']);
});
