// The shifted-clock run of the test controls check (ticket 2027): run.js with TEST_CLOCK_SHIFT_DAYS set loads relay/test/clock-shift.js,
// which moves the real clock ahead, and leaves a clock the test sets for itself alone.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

const RUN = path.join(import.meta.dirname, 'run.js');
const DAY = 86400000;

function runFixture(body: string, shiftDays?: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clock-shift-'));
  try {
    const file = path.join(dir, 'fixture.test.ts');
    fs.writeFileSync(file, "import test from 'node:test';\nimport assert from 'node:assert';\ntest('fixture', () => {\n" + body + '\n});\n');
    const env: Record<string, string | undefined> = { ...process.env, TEST_SLOTS: '0' };
    delete env.TEST_CLOCK_SHIFT_DAYS;
    if (shiftDays !== undefined) env.TEST_CLOCK_SHIFT_DAYS = shiftDays;
    const got = spawnSync(process.execPath, [RUN, file], { env, encoding: 'utf8' });
    return { ok: got.status === 0, out: String(got.stdout) + String(got.stderr) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const AHEAD = 'const ahead = Date.now() - ' + 'performance.timeOrigin;\nassert.ok(ahead > 1.9 * ' + DAY + ' && ahead < 2.1 * ' + DAY + ', String(ahead));\nassert.ok(new Date().getTime() - Date.now() < 1000);';
const REAL = 'const ahead = Date.now() - performance.timeOrigin;\nassert.ok(ahead < 60000, String(ahead));';

test('with a shift the real clock is 2 days ahead, and without one it is the real time', () => {
  const shifted = runFixture(AHEAD, '2');
  assert.ok(shifted.ok, shifted.out);
  const plain = runFixture(REAL);
  assert.ok(plain.ok, plain.out);
  assert.strictEqual(runFixture(AHEAD).ok, false);
  assert.strictEqual(runFixture(REAL, '2').ok, false);
});

test('a value that is not a number of days shifts nothing, and a fixed date the test builds stays fixed', () => {
  assert.ok(runFixture(REAL, 'soon').ok);
  assert.ok(runFixture("assert.strictEqual(new Date('2026-12-27T10:00:00Z').getTime(), 1798365600000);\nassert.strictEqual(Date.UTC(2026, 11, 27, 10), 1798365600000);", '2').ok);
});

test('a clock the test sets with setSystemTime is read as set, shifted or not, and the shift is back once it is reset', () => {
  const SET = "const { setSystemTime } = require('bun:test');\nsetSystemTime(new Date('2026-01-01T10:00:00Z'));\nassert.ok(Math.abs(Date.now() - 1767261600000) < 5000, String(Date.now()));\nassert.ok(Math.abs(new Date().getTime() - 1767261600000) < 5000);\nsetSystemTime();\n";
  assert.ok(runFixture(SET, '2').ok);
  assert.ok(runFixture(SET).ok);
  assert.ok(runFixture(SET + AHEAD, '2').ok);
});
