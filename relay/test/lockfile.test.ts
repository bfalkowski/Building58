// A relay's claim on a state file (relay/lockfile.ts) counts only while its pid is still a relay. A relay
// that was killed leaves its .lock, and its pid can belong to another process by the next start: after a
// reboot, or in a new container (issue #181). Then the next relay must take the file, not refuse to save.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { claim, isRelay } from '../lockfile.ts';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lockfile-'));
const running = (args) => new Promise<any>((resolve) => { const c = spawn(process.execPath, args, { stdio: 'ignore' }); setTimeout(() => resolve(c), 300); });

test('a claim whose pid is now some other process is stale, so the file is taken', async () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const other = await running(['-e', 'setTimeout(() => {}, 30000)']);
  try {
    fs.writeFileSync(file + '.lock', String(other.pid));
    assert.strictEqual(isRelay(other.pid), false);
    assert.strictEqual(claim(file), true);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(process.pid));
  } finally { other.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('a claim whose pid is still a relay counts, so the file is left alone', async () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const relay = await running(['-e', 'setTimeout(() => {}, 30000)', path.join('relay', 'server.js')]);
  try {
    fs.writeFileSync(file + '.lock', String(relay.pid));
    assert.strictEqual(isRelay(relay.pid), true);
    assert.strictEqual(claim(file), false);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(relay.pid));
  } finally { relay.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('a claim whose pid is gone is stale, as before', () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  fs.writeFileSync(file + '.lock', '999999');
  assert.strictEqual(claim(file), true);
  fs.rmSync(d, { recursive: true, force: true });
});

for (const code of ['EPERM', 'ENOSYS']) {
  test('a state folder whose link fails with ' + code + ' still gives one owner, by the wx write', async () => {
    const d = dir(), file = path.join(d, 'tasks.json');
    const link = fs.linkSync;
    const relay = await running(['-e', 'setTimeout(() => {}, 30000)', path.join('relay', 'server.js')]);
    fs.linkSync = () => { throw Object.assign(new Error('link failed'), { code }); };
    try {
      assert.strictEqual(claim(file), true);
      assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(process.pid));
      fs.writeFileSync(file + '.lock', String(relay.pid));
      assert.strictEqual(claim(file), false);
      assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(relay.pid));
      assert.deepStrictEqual(fs.readdirSync(d).filter((n) => n.endsWith('.tmp')), []);
    } finally { fs.linkSync = link; relay.kill(); fs.rmSync(d, { recursive: true, force: true }); }
  });
}

test('a claim removes the temp file of a relay that died between the write and the link', () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const dead = file + '.lock.999999.tmp', live = file + '.lock.' + process.ppid + '.tmp', other = path.join(d, 'x.json.lock.999999.tmp');
  for (const f of [dead, live, other]) fs.writeFileSync(f, '1');
  assert.strictEqual(claim(file), true);
  assert.strictEqual(fs.existsSync(dead), false);
  assert.strictEqual(fs.existsSync(live), true);
  assert.strictEqual(fs.existsSync(other), true);
  fs.rmSync(d, { recursive: true, force: true });
});

test('a lock that is empty and just made is held by the relay still writing its pid, so it is left alone', () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const link = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('link failed'), { code: 'EPERM' }); };
  try {
    fs.writeFileSync(file + '.lock', '');
    assert.strictEqual(claim(file), false);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), '');
  } finally { fs.linkSync = link; fs.rmSync(d, { recursive: true, force: true }); }
});

test('a lock that is empty and old was left by a relay that died before it wrote its pid, so it is taken', () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const link = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('link failed'), { code: 'EPERM' }); };
  try {
    fs.writeFileSync(file + '.lock', '');
    const old = new Date(0);
    fs.utimesSync(file + '.lock', old, old);
    assert.strictEqual(claim(file), true);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(process.pid));
  } finally { fs.linkSync = link; fs.rmSync(d, { recursive: true, force: true }); }
});

test('a lock that is empty and dated in the future is stale, not held for ever', () => {
  const d = dir(), file = path.join(d, 'tasks.json');
  const link = fs.linkSync;
  fs.linkSync = () => { throw Object.assign(new Error('link failed'), { code: 'EPERM' }); };
  try {
    fs.writeFileSync(file + '.lock', '');
    const ahead = new Date(4102444800000);
    fs.utimesSync(file + '.lock', ahead, ahead);
    assert.strictEqual(claim(file), true);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(process.pid));
  } finally { fs.linkSync = link; fs.rmSync(d, { recursive: true, force: true }); }
});
