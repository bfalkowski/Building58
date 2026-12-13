// A browser test that sends a person to do something (run.do idle) or waits on what they do
// (worker.doing) waits on room time, and room time is a frame at most 0.1 s long times the speed.
// A loaded runner draws a frame a second or less, so at speed 1 a walk across the room outlasts
// the test's 120 s wait. Such a file sets the speed (ticket 1428, the third flake of the first coffee).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const DIR = path.join(import.meta.dirname, 'browser');
const WAITS_ON_ROOM_TIME = /action: 'idle'|worker\.doing/;
const SETS_SPEED = /action: 'speed'|run\.speed\(/;
const needsSpeed = (src) => WAITS_ON_ROOM_TIME.test(src) && !SETS_SPEED.test(src);

test('the check finds a file that waits on room time and never sets the speed', () => {
  assert.strictEqual(needsSpeed("run.on('worker.doing', f)"), true);
  assert.strictEqual(needsSpeed("run.do({ action: 'idle', who, do: 'coffee' })"), true);
  assert.strictEqual(needsSpeed("run.do({ action: 'idle', who }); run.do({ action: 'speed', value: 8 })"), false);
  assert.strictEqual(needsSpeed("run.speed({ value: 8 }); run.on('worker.doing', f)"), false);
  assert.strictEqual(needsSpeed('page.goto(address)'), false);
});

test('every browser test that waits on room time sets the speed', () => {
  const bad = fs.readdirSync(DIR).filter((f) => /\.test\.ts$/.test(f) && needsSpeed(fs.readFileSync(path.join(DIR, f), 'utf8')));
  assert.deepStrictEqual(bad, [], 'these wait on room time at speed 1: ' + bad.join(', '));
});
