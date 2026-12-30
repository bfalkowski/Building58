// The context receipt of the other roles (relay/seat-receipt.ts, relay/brief-parts.ts) and the pruning of old receipts
// (relay/receipt.ts prune). Each role brief keeps its text and pushes named parts that join back to it; a record adds the parts,
// the role's skills and the lessons to a receipt, marked loaded only once delivery says so; and a receipt file last
// written more than 30 days ago goes while a newer one stays.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-seat-receipt-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const receipt = await import('../receipt.ts');
const seat = await import('../seat-receipt.ts');
const { leadBrief } = await import('../lead-brief.ts');
const { managerBrief } = await import('../manager-brief.ts');
const { pmBrief, standingBrief, ideaForSeat } = await import('../pm-brief.ts');
const { cooBrief } = await import('../coo.ts');
const { securityBrief } = await import('../security.ts');
const { keeper } = await import('../brief-parts.ts');

const flat = (s) => s.replace(/\s+/g, ' ').trim();
const joined = (sink) => flat(sink.map((x) => x.text).join(''));

test('keeper pushes a part and returns its text, and skips an empty one and a missing sink', () => {
  const sink = [];
  assert.strictEqual(keeper(sink)('a', 'text'), 'text');
  assert.strictEqual(keeper(sink)('b', ''), '');
  assert.strictEqual(keeper(undefined)('c', 'more'), 'more');
  assert.deepStrictEqual(sink, [{ kind: 'brief', name: 'a', text: 'text', how: 'typed' }]);
});

test('each role brief has the same text with a sink as without, and its named parts join back to it', () => {
  const lead = (sink?) => leadBrief('/x/relay', { merge: true, order: true, unstick: true, mechanic: true }, sink);
  let sink = [];
  assert.strictEqual(lead(sink), lead());
  assert.deepStrictEqual(sink.map((x) => x.name), ['role', 'merging', 'order', 'unstick', 'mechanic', 'rest']);
  assert.strictEqual(joined(sink), flat(lead()));
  sink = [];
  assert.deepStrictEqual(leadBrief('/x/relay', {}, sink) === leadBrief('/x/relay'), true);
  assert.deepStrictEqual(sink.map((x) => x.name), ['role', 'merging', 'rest'], 'a switch that is off has no part');

  sink = [];
  assert.strictEqual(managerBrief({ cli: '/c', skills: 'SK ', sink }), managerBrief({ cli: '/c', skills: 'SK ', sink: undefined }));
  assert.deepStrictEqual(sink.map((x) => x.name), ['role']);

  sink = [];
  const args = { idea: 'an idea', mayOrder: true, notes: 'N ', cli: '/c', skills: 'SK ', sink: undefined };
  assert.strictEqual(pmBrief({ ...args, sink }), pmBrief(args));
  assert.deepStrictEqual(sink.map((x) => x.name), ['role', 'order', 'wait', 'idea', 'form']);
  sink = [];
  assert.strictEqual(standingBrief({ ...args, sink }), standingBrief(args));
  assert.deepStrictEqual(sink.map((x) => x.name), ['role', 'wait', 'form']);
  sink = [];
  assert.strictEqual(ideaForSeat({ ...args, repo: '/r', sink }), ideaForSeat({ ...args, repo: '/r' }));
  assert.deepStrictEqual(sink.map((x) => x.name), ['intro', 'role', 'order', 'wait', 'idea', 'form']);

  for (const make of [cooBrief, securityBrief]) {
    sink = [];
    assert.strictEqual(make(sink), make());
    assert.strictEqual(sink[0].name, 'role');
    assert.strictEqual(sink[sink.length - 1].name, 'report');
  }
});

test('record adds the parts and the role skills to a receipt, not loaded until delivery says so, and done marks them', () => {
  const id = 'bbbbbbbb-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'manager', model: 'opus', claudeVersion: '2.1.330', parts: [] });
  const sink = [];
  managerBrief({ cli: '/c', skills: '', sink });
  seat.record(id, 'manager', sink);
  const r = receipt.read(id);
  const role = r.parts.find((p) => p.name === 'role');
  assert.deepStrictEqual([role.kind, role.how, role.loaded, role.why], ['brief', 'typed', false, 'not delivered yet']);
  assert.strictEqual(role.sha256, receipt.sha(sink[0].text));
  assert.ok(!JSON.stringify(r).includes('You are the manager'), 'no text in the receipt');
  seat.done(id, () => {})(null);
  assert.strictEqual(receipt.read(id).parts.find((p) => p.name === 'role').loaded, true);

  const second = 'cccccccc-1111-2222-3333-444444444444';
  receipt.begin(second, { role: 'manager', model: 'opus', claudeVersion: null, parts: [] });
  seat.record(second, 'manager', sink);
  let told = 'unset';
  seat.done(second, (problem) => { told = problem; })('the session ended first');
  const bad = receipt.read(second).parts.find((p) => p.name === 'role');
  assert.deepStrictEqual([bad.loaded, bad.why, told], [false, 'the session ended first', 'the session ended first']);
});

test('a lesson adds a lesson part hashed from its line, and a session with no receipt is skipped', () => {
  const id = 'dddddddd-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'reviewer', model: 'opus', claudeVersion: null, parts: [] });
  seat.record(id, 'reviewer', [], { lessons: [{ id: 'L-7', text: 'a lesson text' }] });
  const got = receipt.read(id).parts.find((p) => p.kind === 'lesson');
  assert.deepStrictEqual([got.name, got.how, got.loaded, got.sha256], ['L-7', 'typed', false, receipt.sha('L-7 a lesson text')]);
  assert.strictEqual(seat.record('eeeeeeee-1111-2222-3333-444444444444', 'reviewer', []), null);
  assert.strictEqual(seat.record(null, 'reviewer', []), null);
});

test('prune deletes a receipt last written more than 30 days ago and keeps a newer one', () => {
  const old = 'ffffffff-1111-2222-3333-444444444444', fresh = 'ffffffff-5555-2222-3333-444444444444';
  for (const id of [old, fresh]) receipt.begin(id, { role: 'dev', model: 'opus', claudeVersion: null, parts: [] });
  const day = 86400000, now = 2000000000000, then = new Date(now - (receipt.KEEP_DAYS + 1) * day);
  fs.utimesSync(receipt.fileOf(old), then, then);
  const almost = new Date(now - (receipt.KEEP_DAYS - 1) * day);
  fs.utimesSync(receipt.fileOf(fresh), almost, almost);
  fs.writeFileSync(path.join(home, 'receipts', 'note.txt'), 'not a receipt');
  fs.utimesSync(path.join(home, 'receipts', 'note.txt'), then, then);
  assert.ok(receipt.prune(now) >= 1);
  assert.strictEqual(receipt.read(old), null);
  assert.ok(receipt.read(fresh), 'a newer receipt stays');
  assert.ok(fs.existsSync(path.join(home, 'receipts', 'note.txt')), 'a file that is not a receipt stays');
  assert.strictEqual(receipt.prune(now), 0, 'nothing is left to prune');
});
