// Update says a container restart is needed when a file docker/start.sh runs changes (relay/update.ts).
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as update from '../loaded-once.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const RUNS_FRESH_EACH_TIME = ['relay/office-hook.ts'];
const startFiles = () => [...new Set([...fs.readFileSync(path.join(ROOT, 'docker', 'start.sh'), 'utf8').matchAll(/\b(?:node|bun) (relay\/[\w.-]+\.[jt]s)/g)].map((m) => m[1]))];

test('every file docker/start.sh runs is on the load-once list, except one that runs fresh each time', () => {
  const files = startFiles();
  assert.ok(files.includes('relay/container-setup.ts') && files.includes('relay/container-forward.ts'), 'the scan finds the start files: ' + files);
  for (const f of files.filter((x) => !RUNS_FRESH_EACH_TIME.includes(x))) assert.ok(update.LOADED_ONCE.includes(f), f + ' runs from docker/start.sh but is not on the load-once list');
});

test('a changed container start file says the container must restart', () => {
  const words = update.onceWords(update.onceIn(['relay/container-forward.ts', 'relay/update.ts']));
  assert.match(words, /relay\/container-forward\.ts changed too\. It runs only when the container starts, so restart the container, or rebuild the image and start it, to use the new code\./);
  assert.doesNotMatch(words, /stop the relay yourself/);
  assert.match(update.onceWords(update.onceIn(['relay/container-setup.ts', 'relay/container-forward.ts'])), /container-forward\.ts and relay\/container-setup\.ts changed too\. They run only when the container starts/);
});

test('a relay start file keeps its own words, and both kinds together give both', () => {
  assert.match(update.onceWords(['relay/supervisor.ts']), /^ relay\/supervisor\.ts changed too\. It runs until you stop the relay yourself, so stop and start it once to use the new code\.$/);
  const both = update.onceWords(['relay/supervisor.ts', 'relay/container-setup.ts']);
  assert.match(both, /stop and start it once to use the new code\. relay\/container-setup\.ts changed too/);
  assert.strictEqual(update.onceWords([]), '');
});

test('a change to the session host asks for a stop and start only when the supervisor cannot hand the sessions over, or the handoff failed', () => {
  const files = ['relay/session-host.ts'];
  const asks = /stop and start it once/;
  assert.match(update.onceWords(files), asks, 'an older supervisor says nothing, and Update asks as before');
  assert.match(update.onceWords(files, 'failed'), asks, 'a failed handoff asks');
  assert.doesNotMatch(update.onceWords(files, 'capable'), asks);
  assert.match(update.onceWords(files, 'capable'), /hands the sessions to a new host when the relay restarts, so none ends\./);
  assert.doesNotMatch(update.onceWords(files, 'ok'), asks);
  assert.match(update.onceWords(files, 'ok'), /handed its sessions to a new host, so none ended\./);
  const both = update.onceWords(['relay/supervisor.ts', 'relay/session-host.ts'], 'ok');
  assert.match(both, /relay\/supervisor\.ts changed too\. It runs until you stop the relay yourself, so stop and start it once/, 'the supervisor still needs it');
  assert.doesNotMatch(both, /session-host\.ts changed too\. It runs/);
});

test('before a restart Update says capable whatever the last handoff was, and after it the value says how it went', () => {
  const files = ['relay/session-host.ts'];
  const before = (v) => update.onceWords(files, update.beforeRestart(v));
  assert.strictEqual(before('ok'), before('failed'), 'a stale ok or failed does not change the plan words');
  assert.match(before('ok'), /Update hands the sessions to a new host when the relay restarts/);
  assert.match(before(undefined), /stop and start it once/, 'an older supervisor still asks');
});
