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

const DRAWS_IN_SOFTWARE = /webgl: true/;
const SMALL_CANVAS = /setViewportSize\(\{ width: [1-5]\d\d,/;
const needsSmallCanvas = (src) => DRAWS_IN_SOFTWARE.test(src) && /worker\.doing/.test(src) && !SMALL_CANVAS.test(src);

test('the check finds a software-drawn file that waits on room time with a large canvas', () => {
  assert.strictEqual(needsSmallCanvas("office({ webgl: true }); run.on('worker.doing', f)"), true);
  assert.strictEqual(needsSmallCanvas("office({ webgl: true }); page.setViewportSize({ width: 400, height: 300 }); run.on('worker.doing', f)"), false);
  assert.strictEqual(needsSmallCanvas("office({ webgl: true }); page.setViewportSize({ width: 1400, height: 1000 }); run.on('worker.doing', f)"), true);
  assert.strictEqual(needsSmallCanvas("office(); run.on('worker.doing', f)"), false);
});

test('the first-coffee test draws a small canvas, so a slow runner still reaches the next step in time', () => {
  const src = fs.readFileSync(path.join(DIR, 'look.test.ts'), 'utf8');
  const body = src.slice(src.indexOf("pageTest('the first coffee after the swap"), src.indexOf("pageTest('fx=off"));
  assert.ok(body.includes('worker.doing'));
  assert.ok(SMALL_CANVAS.test(body), 'the first-coffee test sets a small canvas');
});

test('every browser test that waits on room time sets the speed', () => {
  const bad = fs.readdirSync(DIR).filter((f) => /\.test\.ts$/.test(f) && needsSpeed(fs.readFileSync(path.join(DIR, f), 'utf8')));
  assert.deepStrictEqual(bad, [], 'these wait on room time at speed 1: ' + bad.join(', '));
});
