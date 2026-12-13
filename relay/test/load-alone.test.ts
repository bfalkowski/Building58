// Every relay module loads when it is the first one a process imports. The relay's modules import each other
// in a loop, so the module a process loads first decides the order of the rest. A module that reads another
// while it loads, such as terminal.onEnd(fn) at its top level, then reads one that has not finished, and that
// throws "Cannot access ... before initialization". So a module adds its callbacks in relay/hooks.ts, which
// imports no relay module, and reads other modules only inside its functions. Each module here loads in a
// fresh Bun process of its own. Entry scripts are left out: the files that start with #!, which run a command
// when they load, and relay/worker.ts, which starts the relay's server.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const DIR = path.join(import.meta.dirname, '..');
const AT_ONCE = 16;

const entry = (file) => file === 'worker.ts' || fs.readFileSync(path.join(DIR, file), 'utf8').startsWith('#!');
const modules = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && !entry(f)).sort();

function loadAlone(file, home) {
  return new Promise<{ code: number | null; said: string }>((done) => {
    const child = spawn(process.execPath, ['-e', 'await import(' + JSON.stringify(file) + '); process.exit(0);'], { env: { ...process.env, HOME: home, RELAY_TERMINAL: '0' }, stdio: ['ignore', 'ignore', 'pipe'] });
    let said = '';
    child.stderr.on('data', (d) => { said += d; });
    child.on('exit', (code) => done({ code, said }));
  });
}

async function failures(dir, files) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'load-alone-'));
  try {
    const out = [];
    for (let i = 0; i < files.length; i += AT_ONCE) {
      const got = await Promise.all(files.slice(i, i + AT_ONCE).map((f) => loadAlone(path.join(dir, f), home)));
      got.forEach((r, k) => { if (r.code !== 0) out.push(files[i + k] + ': ' + (r.said.split('\n').find((l) => /Error/.test(l)) || 'exit ' + r.code)); });
    }
    return out;
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
}

test('each relay module loads when it is the first one loaded', async () => {
  const files = modules();
  assert.ok(files.length > 150, 'it found the relay modules: ' + files.length);
  assert.deepStrictEqual(await failures(DIR, files), []);
});

test('a module that reads another one in the loop while it loads is found', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-alone-loop-'));
  try {
    fs.writeFileSync(path.join(dir, 'a.ts'), "import * as b from './b.ts';\nconst hooks: Function[] = [];\nconst onEnd = (fn) => { hooks.push(fn); };\nexport { onEnd, b };\n");
    fs.writeFileSync(path.join(dir, 'b.ts'), "import * as a from './a.ts';\na.onEnd(() => {});\nexport const named = 'b';\n");
    fs.writeFileSync(path.join(dir, 'c.ts'), "import * as d from './d.ts';\nexport const later = () => d.named;\n");
    fs.writeFileSync(path.join(dir, 'd.ts'), "import * as c from './c.ts';\nexport const named = 'd';\nexport const back = () => c.later();\n");
    const found = await failures(dir, ['a.ts', 'b.ts', 'c.ts', 'd.ts']);
    assert.strictEqual(found.length, 1, found.join('\n'));
    assert.match(found[0], /^a\.ts: .*before initialization/, 'a loads b first, and b reads a, which has not finished');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
