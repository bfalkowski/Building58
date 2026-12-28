// The rehearsal of the move to k3s (relay/move-rehearsal.ts): it reports each file or table that differs after the move and after the way
// back, passes a faithful copy, and refuses a work folder or a database that is not new. Tables run through fake readers and movers, since
// the real dump and restore need a server (relay/test/backup-real.test.ts covers those).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { rehearseFiles, rehearseTables, compareTables, report, main } from '../move-rehearsal.ts';
import { removeDir } from './helpers.ts';

function volume() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-rehearsal-test-'));
  const state = path.join(root, 'state');
  fs.mkdirSync(path.join(state, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(state, 'a.json'), '{"a":1}');
  fs.writeFileSync(path.join(state, 'sub', 'b.txt'), 'bee');
  fs.writeFileSync(path.join(state, 'secret'), 'x', { mode: 0o600 });
  fs.chmodSync(path.join(state, 'secret'), 0o600);
  fs.symlinkSync('a.json', path.join(state, 'link'));
  return { root, state, work: path.join(root, 'work') };
}

test('a faithful copy reports nothing, and the live folder is only read', () => {
  const v = volume();
  try {
    const before = fs.readFileSync(path.join(v.state, 'a.json'), 'utf8');
    const found = rehearseFiles({ state: v.state }, v.work);
    assert.deepStrictEqual(found, []);
    assert.strictEqual(fs.readFileSync(path.join(v.work, 'compose', 'state', 'sub', 'b.txt'), 'utf8'), 'bee');
    assert.strictEqual(fs.readlinkSync(path.join(v.work, 'k3s', 'state', 'link')), 'a.json');
    assert.strictEqual(fs.readFileSync(path.join(v.state, 'a.json'), 'utf8'), before);
    assert.strictEqual(report(found), 'The state is the same after the move and after the way back.');
  } finally { removeDir(v.root); }
});

test('each file that differs after the move or after the way back is named under its step', () => {
  const v = volume();
  try {
    const copy = (from: string, to: string) => {
      fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
      if (to.includes(path.sep + 'k3s' + path.sep)) {
        fs.writeFileSync(path.join(to, 'a.json'), '{"a":2}');
        fs.rmSync(path.join(to, 'sub', 'b.txt'));
      } else {
        fs.chmodSync(path.join(to, 'secret'), 0o644);
        fs.writeFileSync(path.join(to, 'extra'), 'e');
      }
    };
    const found = rehearseFiles({ state: v.state }, v.work, copy);
    const text = report(found);
    assert.match(text, /DIFFERS \(move\) file state\/a\.json: the content differs/);
    assert.match(text, /DIFFERS \(move\) file state\/sub\/b\.txt: missing after/);
    assert.match(text, /DIFFERS \(way back\) file state\/secret: mode 600 became 644/);
    assert.match(text, /DIFFERS \(way back\) file state\/extra: new after/);
    assert.strictEqual(found.filter((d) => d.step === 'move' && /secret|extra/.test(d.name)).length, 0);
  } finally { removeDir(v.root); }
});

test('tables: a table that differs, and one that is missing, are named; equal tables pass', async () => {
  assert.deepStrictEqual(compareTables({ t: { rows: 1, digest: 'a' } }, { t: { rows: 1, digest: 'a' } }), []);
  const dbs = { source: 'postgres://u:p@h/one', target: 'postgres://u:p@h/two', back: 'postgres://u:p@h/three' };
  const data: Record<string, any> = {
    [dbs.source]: { s_a: { rows: 2, digest: 'x' }, l_b: { rows: 5, digest: 'y' }, s_c: { rows: 1, digest: 'z' } },
    [dbs.target]: {},
    [dbs.back]: {}
  };
  const move = async (from: string, to: string) => {
    data[to] = structuredClone(data[from]);
    if (to === dbs.target) { delete data[to].s_c; data[to].l_b.rows = 4; }
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-rehearsal-test-'));
  try {
    const found = await rehearseTables(dbs, root, { read: async (u) => data[u], move });
    assert.deepStrictEqual(found.map((d) => d.step + ' ' + d.name + ' ' + d.why), ['move l_b 5 rows became 4', 'move s_c missing after', 'way back l_b 5 rows became 4', 'way back s_c missing after']);
    data[dbs.target] = {}; data[dbs.back] = {};
    const same = await rehearseTables(dbs, root, { read: async (u) => data[u], move: async (f, t) => { data[t] = structuredClone(data[f]); } });
    assert.deepStrictEqual(same, []);
  } finally { removeDir(root); }
});

test('a target that holds tables, or the same database twice, is refused; empty and different ones are allowed', async () => {
  const dbs = { source: 'postgres://u:p@h/one', target: 'postgres://u:p@h/two', back: 'postgres://u:p@h/three' };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-rehearsal-test-'));
  const moved: string[] = [];
  const hooks = (tables: Record<string, any>) => ({ read: async (u: string) => tables[u] || {}, move: async (_f: string, t: string) => { moved.push(t); } });
  try {
    await assert.rejects(rehearseTables({ ...dbs, back: dbs.source }, root, hooks({})), /three different databases/);
    await assert.rejects(rehearseTables(dbs, root, hooks({ [dbs.target]: { s_x: { rows: 1, digest: 'a' } } })), /--target is not empty/);
    await assert.rejects(rehearseTables(dbs, root, hooks({ [dbs.back]: { s_x: { rows: 1, digest: 'a' } } })), /--back is not empty/);
    assert.deepStrictEqual(moved, []);
    await rehearseTables(dbs, root, hooks({}));
    assert.deepStrictEqual(moved, [dbs.target, dbs.back]);
  } finally { removeDir(root); }
});

test('a failure line holds none of the three database URLs or their passwords', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-rehearsal-test-'));
  const errors: string[] = [];
  const e = console.error;
  console.error = (m: string) => { errors.push(m); };
  const urls = [['srcpw', 'one'], ['tgtpw', 'two'], ['backpw', 'three']].map(([pw, db]) => 'postgres://u' + ':' + pw + '@h/' + db);
  try {
    const dump = path.join(root, 'v'); fs.mkdirSync(dump);
    const hooks = { read: async () => ({}), move: async (_f: string, t: string) => { throw new Error('restore failed on ' + t + ' with password tgtpw'); } };
    const code = await main(['--volume', 'v=' + dump, '--work', path.join(root, 'w'), '--database', urls[0], '--target', urls[1], '--back', urls[2]], hooks);
    assert.strictEqual(code, 2);
    assert.ok(errors.join('\n').includes('The rehearsal stopped'));
    for (const secret of ['srcpw', 'tgtpw', 'backpw']) assert.ok(!errors.join('\n').includes(secret));
  } finally { console.error = e; removeDir(root); }
});

test('the command refuses a work folder that is not empty, and a missing volume, and runs on a good one', async () => {
  const v = volume();
  const errors: string[] = [];
  const logs: string[] = [];
  const e = console.error; const l = console.log;
  console.error = (m: string) => { errors.push(m); }; console.log = (m: string) => { logs.push(m); };
  try {
    fs.mkdirSync(v.work); fs.writeFileSync(path.join(v.work, 'x'), 'x');
    assert.strictEqual(await main(['--volume', 'state=' + v.state, '--work', v.work]), 2);
    assert.match(errors.join('\n'), /is not empty/);
    assert.strictEqual(await main(['--volume', 'state=' + path.join(v.root, 'nope'), '--work', path.join(v.root, 'w2')]), 2);
    assert.match(errors.join('\n'), /is not a folder/);
    assert.strictEqual(await main(['--database', 'postgres://u:p@h/one']), 2);
    assert.strictEqual(await main(['--volume', 'state=' + v.state, '--work', path.join(v.root, 'w3')]), 0);
    assert.match(logs.join('\n'), /The state is the same/);
  } finally { console.error = e; console.log = l; removeDir(v.root); }
});
