// 2257 part 1: notes and progress comments reach Jira while it is the mirror (relay/ticket-mirror.ts, relay/jira-comments.ts), with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { create } from '../jira-comments.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-mirror-comments-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = () => ({ title: 'A', body: 'B', status: 'ready', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });

async function rig() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const mirrorStore = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const room: any = memory.open();
  const raw = room.update.bind(room);
  room.addNote = async (p, id, note) => raw(p, id, { notes: ((await room.get(p, id)).notes || []).concat(note) });
  const clock = fakeClock();
  const mirror = mirrors.attach(room, mirrorStore, { file: path.join(dir, 'm-' + n++ + '.json'), clock, retryMs: 5, maxRetryMs: 10 });
  const made = await room.create('p', fields());
  await mirror.idle();
  const texts = () => (f.issues.get(mirror.mirrorId('p', made.id)).comments as any[]).map((c) => JSON.stringify(c.body));
  return { f, room, mirror, made, texts, mirrorStore, clock };
}

test('a note on a mirrored ticket makes one comment with who wrote it, and the same note again makes no second one', async () => {
  const { room, mirror, made, texts } = await rig();
  const note = { by: 'PM', at: '2026-12-29T10:00:00.000Z', text: 'First.' };
  await room.addNote('p', made.id, note);
  await mirror.idle();
  assert.strictEqual(texts().length, 1);
  assert.match(texts()[0], /office-note by PM/);
  assert.match(texts()[0], /First\./);
  await room.addNote('p', made.id, note);
  await room.update('p', made.id, { notes: [note] });
  await mirror.idle();
  assert.strictEqual(texts().length, 1, 'the same note is not sent twice');
  await room.addNote('p', made.id, { by: 'you', at: '2026-12-29T10:01:00.000Z', text: 'Second.' });
  await mirror.idle();
  assert.deepStrictEqual(texts().map((t) => /Second|First/.exec(t)[0]), ['First', 'Second']);
});

test('a note carrying a key is scrubbed before it is sent', async () => {
  const { room, mirror, made, texts } = await rig();
  await room.addNote('p', made.id, { by: 'Dev', at: 'x', text: 'token=abcd1234efgh5678 here' });
  await mirror.idle();
  assert.doesNotMatch(texts()[0], /abcd1234efgh5678/);
});

test('progress comments go out through the mirror with the worker name, and a repeat gives none', async () => {
  const { room, mirror, made, texts } = await rig();
  const comments = create({ who: () => 'Dev Ada', store: { addNote: async (c, id, note) => { mirror.comment(c, id, note); } }, file: path.join(dir, 'c-' + n++ + '.json'), log: () => {} });
  const task: any = { id: 't', ticket: made.id, ticketAt: 'x', state: 'building', pr: null };
  await comments.observe('p', task, 'created', false);
  await comments.observe('p', task, 'created', false);
  task.pr = 'https://github.com/o/r/pull/7';
  await comments.observe('p', task, 'pr', false);
  await room.addNote('p', made.id, { by: 'PM', at: 'y', text: 'Between.' });
  task.state = 'done';
  await comments.observe('p', task, 'state', true);
  await mirror.idle();
  const all = texts();
  assert.strictEqual(all.length, 4);
  assert.match(all[0], /Started.*By: Dev Ada\./);
  assert.match(all[1], /PR opened.*pull\/7.*By: Dev Ada\./);
  assert.match(all[2], /Between/);
  assert.match(all[3], /Merged/);
  assert.doesNotMatch(all[3], /By:/);
});

test('a comment Jira refuses is set aside after its tries, and a note of another ticket still arrives', async () => {
  const { room, mirror, made, texts, mirrorStore, clock, f } = await rig();
  const other = await room.create('p', fields());
  await mirror.idle();
  const real = mirrorStore.addNote.bind(mirrorStore);
  mirrorStore.addNote = async (p, id, note) => { if (note.text === 'refuse me') throw Object.assign(new Error('bad comment'), { status: 400 }); return real(p, id, note); };
  const was = console.error;
  console.error = () => {};
  try {
    mirror.comment('p', made.id, { by: 'the relay', text: 'refuse me' });
    await room.addNote('p', other.id, { by: 'PM', at: 'z', text: 'After.' });
    for (let i = 0; i < 20 && mirror.failed().length === 0; i++) { await mirror.idle(); clock.advance(1000); }
    await mirror.idle();
  } finally { console.error = was; }
  assert.strictEqual(mirror.failed().length, 1);
  assert.strictEqual(texts().length, 0);
  assert.match(JSON.stringify((f.issues.get(mirror.mirrorId('p', other.id)).comments as any[]).map((c) => c.body)), /After\./);
});

test('evidence, review and CI comments go out through the mirror, in order, once each', async () => {
  const { mirror, made, texts } = await rig();
  const comments = create({ store: { addNote: async (c, id, note) => { mirror.comment(c, id, note); } }, file: path.join(dir, 'c-' + n++ + '.json'), log: () => {} });
  const PR = 'https://github.com/o/r/pull/7';
  const task: any = { id: 't', ticket: made.id, ticketAt: 'x', state: 'in_review', pr: PR };
  const review = ['Verdict: merge', '', 'Criteria:', '1. Met: evidence is sent', '2. Not met: CI line'].join('\n');
  await comments.evidence('p', task, { body: 'no section here', head: 'a1' });
  await comments.evidence('p', task, { body: 'no section here', head: 'a1' });
  await comments.review('p', task, { url: PR + '#issuecomment-1', kind: 'merge', body: review });
  await comments.ci('p', task, { checks: [{ name: 'pipeline', conclusion: 'SUCCESS' }], url: 'https://github.com/o/r/actions/runs/3' });
  await mirror.idle();
  const all = texts();
  assert.strictEqual(all.length, 3);
  assert.match(all[0], /none was given/);
  assert.match(all[1], /not met: CI line/);
  assert.match(all[2], /all green.*runs\/3/);
});
