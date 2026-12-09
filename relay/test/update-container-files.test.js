'use strict';
// Update says a container restart is needed when a file docker/start.sh runs changes (relay/update.js).
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const update = require('../loaded-once.ts');

const ROOT = path.join(__dirname, '..', '..');
const RUNS_FRESH_EACH_TIME = ['relay/office-hook.ts'];
const startFiles = () => [...new Set([...fs.readFileSync(path.join(ROOT, 'docker', 'start.sh'), 'utf8').matchAll(/\b(?:node|bun) (relay\/[\w.-]+\.[jt]s)/g)].map((m) => m[1]))];

test('every file docker/start.sh runs is on the load-once list, except one that runs fresh each time', () => {
  const files = startFiles();
  assert.ok(files.includes('relay/container-setup.ts') && files.includes('relay/container-forward.js'), 'the scan finds the start files: ' + files);
  for (const f of files.filter((x) => !RUNS_FRESH_EACH_TIME.includes(x))) assert.ok(update.LOADED_ONCE.includes(f), f + ' runs from docker/start.sh but is not on the load-once list');
});

test('a changed container start file says the container must restart', () => {
  const words = update.onceWords(update.onceIn(['relay/container-forward.js', 'relay/update.js']));
  assert.match(words, /relay\/container-forward\.js changed too\. It runs only when the container starts, so restart the container, or rebuild the image and start it, to use the new code\./);
  assert.doesNotMatch(words, /stop the relay yourself/);
  assert.match(update.onceWords(update.onceIn(['relay/container-setup.ts', 'relay/container-forward.js'])), /container-forward\.js and relay\/container-setup\.ts changed too\. They run only when the container starts/);
});

test('a relay start file keeps its own words, and both kinds together give both', () => {
  assert.match(update.onceWords(['relay/supervisor.js']), /^ relay\/supervisor\.js changed too\. It runs until you stop the relay yourself, so stop and start it once to use the new code\.$/);
  const both = update.onceWords(['relay/supervisor.js', 'relay/container-setup.ts']);
  assert.match(both, /stop and start it once to use the new code\. relay\/container-setup\.ts changed too/);
  assert.strictEqual(update.onceWords([]), '');
});
