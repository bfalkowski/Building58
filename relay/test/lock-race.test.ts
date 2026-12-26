// Two relays that start together can both find one stale lock. Exactly one takes it (relay/lockfile.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';

const TAKE = "const { claim } = require(process.argv[1]); process.stdout.write(String(claim(process.argv[2])));";

// A winner stays alive, and its command line names relay/server.ts, so a loser sees a live relay.
const run = (file) => new Promise<any>((resolve) => {
  const c = spawn(process.execPath, ['-e', TAKE + 'setTimeout(() => {}, 30000);', path.join(import.meta.dirname, '..', 'lockfile.ts'), file, 'relay/server.ts'], { stdio: ['ignore', 'pipe', 'inherit'] });
  c.stdout.once('data', (d) => resolve({ c, said: String(d) }));
});

test('two takeovers of one stale lock: exactly one wins', async () => {
  for (let round = 0; round < 20; round++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockrace-')), file = path.join(d, 'tasks.json');
    try {
      fs.writeFileSync(file + '.lock', '999999');
      const both = await Promise.all([run(file), run(file)]);
      both.forEach((x) => x.c.kill());
      const results = both.map((x) => x.said);
      assert.strictEqual(results.filter((x) => x === 'true').length, 1, 'round ' + round + ': ' + results.join());
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

test('a guard left by a dead relay does not stop a takeover of a stale lock', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockguard-')), file = path.join(d, 'tasks.json');
  try {
    fs.writeFileSync(file + '.lock', '999999');
    fs.writeFileSync(file + '.lock.takeover', '999998');
    const { claim } = require('../lockfile.ts');
    assert.strictEqual(claim(file), true);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), String(process.pid));
    assert.strictEqual(fs.existsSync(file + '.lock.takeover'), false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('an empty guard left long ago is not a live one, so the takeover goes on', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockguard-')), file = path.join(d, 'tasks.json');
  try {
    fs.writeFileSync(file + '.lock', '999999');
    fs.writeFileSync(file + '.lock.takeover', '');
    fs.utimesSync(file + '.lock.takeover', new Date(0), new Date(0));
    assert.strictEqual(require('../lockfile.ts').claim(file), true);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('an empty guard just made is held by the relay still writing it, so the takeover does not go on', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockguard-')), file = path.join(d, 'tasks.json');
  try {
    fs.writeFileSync(file + '.lock', '999999');
    fs.writeFileSync(file + '.lock.takeover', '');
    assert.strictEqual(require('../lockfile.ts').claim(file), false);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), '999999');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('a guard held by a live relay makes the takeover wait: this relay does not save, and the lock is left alone', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockguard-')), file = path.join(d, 'tasks.json');
  const holder = spawn(process.execPath, ['-e', 'process.stdout.write("up"); setTimeout(() => {}, 30000)', 'relay/server.ts'], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    await new Promise<any>((r) => holder.stdout.once('data', r));
    fs.writeFileSync(file + '.lock', '999999');
    fs.writeFileSync(file + '.lock.takeover', String(holder.pid));
    assert.strictEqual(require('../lockfile.ts').claim(file), false);
    assert.strictEqual(fs.readFileSync(file + '.lock', 'utf8'), '999999');
  } finally { holder.kill(); fs.rmSync(d, { recursive: true, force: true }); }
});
