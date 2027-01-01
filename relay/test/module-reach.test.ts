// The dead module check (relay/module-reach.ts, ticket 1374): each module of relay/ and office/ is reachable from an entry point.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { orphans, dead } from '../module-reach.ts';

function tree(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'module-reach-'));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

test('a module nothing reaches is dead, and the ones an entry point leads to are not', () => {
  const dir = tree({
    'package.json': '{"scripts":{"relay":"bun relay/server.ts"}}',
    'relay/server.ts': "import { a } from './a.ts';\nimport('./lazy');\nconst p = path.join(import.meta.dirname, 'spawned.ts');",
    'relay/a.ts': "import b from './sub/b.ts';",
    'relay/sub/b.ts': '',
    'relay/lazy.ts': '',
    'relay/spawned.ts': '',
    'relay/forgotten.ts': '',
    'office/index.html': '<script src="page.js"></script>',
    'office/page.js': "import '../shared/s.js';",
    'shared/s.js': '',
    'office/unused.js': '',
  });
  try {
    assert.deepEqual(orphans(dir), ['office/unused.js', 'relay/forgotten.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a module only a test or itself or a dead module uses is dead', () => {
  const dir = tree({
    'package.json': '{}',
    'relay/test/a.test.ts': "import '../a.ts';",
    'relay/a.ts': "import './b.ts';",
    'relay/b.ts': "import './a.ts';",
  });
  try {
    assert.deepEqual(orphans(dir), ['relay/a.ts', 'relay/b.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a bare word in a reached file is not a use of the module with that name', () => {
  const dir = tree({ 'package.json': '{"scripts":{"x":"bun relay/server.ts"}}', 'relay/server.ts': '// the clean state of the room', 'relay/clean.ts': '', 'relay/state.ts': '' });
  try {
    assert.deepEqual(orphans(dir), ['relay/clean.ts', 'relay/state.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a module in relay/module-reach-allowed.json is let through', () => {
  const dir = tree({ 'package.json': '{}', 'relay/tool.ts': '', 'relay/other.ts': '', 'relay/module-reach-allowed.json': '{"relay/tool.ts":"run by hand"}' });
  try {
    assert.deepEqual(dead(dir), ['relay/other.ts']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('main has no dead module', () => {
  assert.deepEqual(dead(path.resolve(import.meta.dirname, '..', '..')), []);
});
