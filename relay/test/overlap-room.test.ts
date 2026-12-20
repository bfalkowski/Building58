// The overlap warning through a real relay with a fake claude and a fake gh: two Devs change one file in their own
// checkouts, and the later ticket gets the one note, the Floor shows it, and each desk shows its lines (relay/overlap.ts).
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, removeDir, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

test('two Devs change one file: the later ticket gets the note, and the Floor shows it and the lines', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_RESUME: '1', RELAY_OVERLAP_SECONDS: '1' }, undefined, {});
  t.after(async () => { try { await R.kill().catch(() => {}); await R.remove(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home);
  const file = async (title) => (await R.call('POST', '/tickets', { title, body: 'Change a.txt.', repo })).body.ticket;
  const start = async (ticket) => (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
  const first = await file('First change'), second = await file('Second change');
  const a = await start(first);
  const b = await start(second);
  fs.writeFileSync(path.join(a.worktree, 'a.txt'), 'first\n');
  sh(a.worktree, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'first');
  fs.writeFileSync(path.join(b.worktree, 'a.txt'), 'second\nmore\n');
  fs.writeFileSync(path.join(b.worktree, 'extra.txt'), 'x\n');

  const notesOf = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket.notes;
  const note = await until(async () => (await notesOf(second.id)).find((n) => /^Overlap with /.test(n.text)), 'the note on the later ticket');
  assert.strictEqual(note.by, 'the relay');
  assert.ok(note.text.startsWith('Overlap with ' + first.id + ': the file a.txt '), note.text);
  assert.deepStrictEqual((await notesOf(first.id)).filter((n) => /^Overlap with /.test(n.text)), []);

  const desks = await until(async () => {
    const rows = (await R.call('GET', '/floor')).body.sessions.filter((r) => r.role === 'Dev' && r.desk && r.desk.changes);
    return rows.length === 2 && rows;
  }, 'both desks to show their lines');
  const byTicket = Object.fromEntries(desks.map((r) => [r.desk.ticket, r.desk.changes]));
  assert.deepStrictEqual([byTicket[first.id].added, byTicket[first.id].removed], [1, 1]);
  assert.deepStrictEqual([byTicket[second.id].added, byTicket[second.id].removed], [3, 1]);
  assert.deepStrictEqual(byTicket[second.id].overlaps, [{ ticket: first.id, files: ['a.txt'], later: true }]);
  assert.deepStrictEqual(byTicket[first.id].overlaps, [{ ticket: second.id, files: ['a.txt'], later: false }]);

  assert.strictEqual((await notesOf(second.id)).filter((n) => /^Overlap with /.test(n.text)).length, 1, 'one note for the pair');
});
