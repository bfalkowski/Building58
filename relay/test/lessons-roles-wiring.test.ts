// The wiring of the lessons block (ticket 1485) through a real relay with a fake claude: the standing PM session keeps
// the ids of its brief (its typed text is read in lessons-roles-brief.test.ts); the Lead's brief carries the block, and the brief typed
// again when a setting changes (the same path as after a refresh, briefLead) carries it again with the ids kept again;
// with Use lessons off the Lead's brief is typed again with no block and nothing more is kept.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { relay, makeRepo, until } from './helpers.ts';

const CHANNEL = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'world.json'), 'utf8')).channel;
const roomCall = async (R, method, p, body?) => {
  const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + p, { method, headers: { Authorization: 'Bearer test-key-for-the-relay-tests', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
};
let R: any;
const BLOCK = 'Lessons: mistakes the room has seen';
const RULE = 'Zebra stripes never wash out.';
const leadT = async (id) => (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id);
const terminalOf = async (R, id) => (await roomCall(R, 'GET', '/terminals')).body.terminals.find((x) => x.id === id);
const count = (screen, text) => screen.split(text).length - 1;
const leadBriefs = (screen) => screen.split('GOT[You are the Lead of this room.').slice(1).map((x) => x.split(']')[0]);

test('the standing PM and the Lead are briefed with the lessons block, again when briefed again, and not with the switch off', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-lessons-wiring-'));
  const ruleId = 'L-1';
  const file = path.join(dir, 'lessons.jsonl');
  fs.writeFileSync(file, JSON.stringify({ v: 1, id: ruleId, text: RULE, tier: 'rule', repo: 'all', roles: ['pm', 'lead'], source: 'person', seen: [], check: null, cannotCheck: false, retired: null }) + '\n');
  R = await relay({ RELAY_PM_SEAT: '1', RELAY_LESSONS_FILE: file });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); fs.rmSync(dir, { recursive: true, force: true }); });
  const repo = makeRepo(R.home);

  await t.test('the standing PM\'s brief carries the block and the session keeps the ids', async () => {
    const [seat] = await until(async () => { const l = (await roomCall(R, 'GET', '/terminals')).body.terminals.filter((x) => x.running && x.role === 'pm' && x.standing); return l.length && l; }, 'the standing PM');
    await until(async () => (await terminalOf(R, seat.id)).lessonBriefs, 'the PM session to keep the ids of its brief');
    const kept = (await terminalOf(R, seat.id)).lessonBriefs;
    assert.ok(kept.length >= 1 && kept[0].brief === 'pm' && kept[0].ids.includes(ruleId), JSON.stringify(kept));
  });

  await t.test('the Lead\'s brief carries the block, and the brief typed again after a setting changes carries it again', async () => {
    const lead = (await R.call('POST', '/terminals', { cwd: repo })).body;
    for (const name of ['UserPromptSubmit', 'Stop']) await R.hook({ hook_event_name: name, session_id: lead.sessionId.slice(0, 12), title: '' });
    assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id })).status, 200);
    await until(async () => count(await R.screen(lead.id), 'GOT[You are the Lead of this room.') === 1, 'the Lead\'s brief');
    assert.ok(leadBriefs(await R.screen(lead.id))[0].includes(RULE), 'the block is in the typed brief');
    assert.deepStrictEqual((await leadT(lead.id)).lessonBriefs.map((b) => [b.brief, b.ids.includes(ruleId)]), [['lead', true]]);

    await R.call('POST', '/settings', { values: { leadOrder: true } });
    await until(async () => count(await R.screen(lead.id), 'GOT[You are the Lead of this room.') === 2, 'the brief typed again');
    assert.ok(leadBriefs(await R.screen(lead.id))[1].includes(RULE), 'the block is in the second brief too');
    const kept = (await leadT(lead.id)).lessonBriefs;
    assert.strictEqual(kept.length, 2);
    assert.deepStrictEqual(kept[1].ids, kept[0].ids);

    await R.call('POST', '/settings', { values: { lessons: false } });
    await R.call('POST', '/settings', { values: { leadOrder: false } });
    await until(async () => count(await R.screen(lead.id), 'GOT[You are the Lead of this room.') === 3, 'the third brief');
    const all = leadBriefs(await R.screen(lead.id));
    assert.ok(all[0].includes(RULE) && all[1].includes(RULE) && !all[2].includes(RULE) && !all[2].includes(BLOCK), 'with the switch off the third brief has no block');
    assert.strictEqual((await leadT(lead.id)).lessonBriefs.length, 2, 'and nothing more is kept');
  });
});
