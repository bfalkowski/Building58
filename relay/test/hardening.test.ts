// F9: the container, the image and CI hold no more than they need, and a session's token is compared in constant
// time. compose.yaml drops every capability but the ones docker/start.sh hands the relay, and stops new privileges;
// the egress and front services run as node, read-only, with none. The image's base and every action in the
// workflows are pinned to a digest or a commit, so a moved tag changes nothing.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const ROOT = path.join(import.meta.dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('a session token matches only itself, in constant time', () => {
  const { sameToken } = require('../terminal.ts');
  assert.strictEqual(sameToken('abc123', 'abc123'), true);
  for (const [a, b] of [['abc123', 'abc124'], ['abc123', 'abc12'], ['abc123', ''], ['', ''], [undefined, 'x'], [null, '']]) assert.strictEqual(sameToken(a, b), false, a + ' / ' + b);
  const source = read('relay/terminal.ts');
  assert.match(source, /function sameToken[^]*?crypto\.timingSafeEqual/);
  assert.doesNotMatch(source, /\.token === token|token === [a-z.]*\.token/, 'no plain compare of a token');
});

test('compose.yaml: the room keeps only the capabilities its start hands on; egress and front run as node, read-only, with none', () => {
  const yaml = read('compose.yaml');
  const service = (name) => yaml.split(/\n {2}(?=\w[\w-]*:\n)/).find((s) => s.startsWith(name + ':')) || '';
  for (const name of ['room', 'egress', 'front']) {
    const s = service(name);
    assert.match(s, /security_opt: \["no-new-privileges:true"\]/, name);
    assert.match(s, /cap_drop: \["ALL"\]/, name);
    assert.match(s, /pids_limit: /, name);
  }
  assert.match(service('room'), /cap_add: \["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETUID", "SETGID", "KILL"\]/);
  for (const name of ['egress', 'front']) {
    const s = service(name);
    assert.match(s, /user: node/, name);
    assert.match(s, /read_only: true/, name);
    assert.match(s, /tmpfs: \["\/tmp"\]/, name);
    assert.doesNotMatch(s, /cap_add/, name);
  }
});

test('the image\'s base is pinned by digest, and every action by commit', () => {
  assert.match(read('Dockerfile'), /^FROM debian:bookworm-slim@sha256:[0-9a-f]{64}$/m);
  const dir = path.join(ROOT, '.github', 'workflows');
  const uses = fs.readdirSync(dir).flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => f + ': ' + m[1]));
  assert.ok(uses.length >= 20, 'the check finds the actions');
  assert.deepStrictEqual(uses.filter((u) => !/@[0-9a-f]{40}$/.test(u) && !/: \.\//.test(u)), [], 'actions not pinned to a commit');
});
