// The lint rules in eslint.config.js, run on a small example of each kind. An example that stops failing means a rule was loosened.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { ESLint } from 'eslint';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

async function ruleIds(file, text) {
  const eslint = new ESLint({ cwd: ROOT });
  const [r] = await eslint.lintText(text, { filePath: path.join(ROOT, file) });
  return r.messages.map((m) => m.ruleId);
}

test('prefer-const fails a let that is never reassigned, in relay, office and tests', async () => {
  for (const file of ['relay/example.js', 'office/example.js', 'relay/test/example.test.js']) {
    assert.deepStrictEqual(await ruleIds(file, "let x = 1;\nconsole.log(x);\n"), ['prefer-const'], file);
  }
});

test('a let that is reassigned passes prefer-const', async () => {
  assert.deepStrictEqual(await ruleIds('relay/example.js', "let x = 1;\nx += 1;\nconsole.log(x);\n"), []);
});

const TEST_FILE = 'relay/test/example.test.ts';

test('local/no-wall-clock fails Date.now(), new Date() and setTimeout in a relay test', async () => {
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "console.log(Date.now());\n"), ['local/no-wall-clock']);
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "console.log(new Date());\n"), ['local/no-wall-clock']);
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "setTimeout(() => {}, 10);\n"), ['local/no-wall-clock']);
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "globalThis.setTimeout(() => {}, 10);\n"), ['local/no-wall-clock']);
});

test('local/no-wall-clock passes a fixed date and code outside relay/test', async () => {
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "console.log(new Date('2026-12-15T00:00:00Z'), Date.parse('2026-12-15'));\n"), []);
  assert.deepStrictEqual(await ruleIds('relay/example.ts', "console.log(Date.now());\n"), []);
});

test('local/no-wall-clock passes a file that injects its clock', async () => {
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "import { mock } from 'node:test';\nmock.timers.enable({ apis: ['Date'], now: 0 });\nconsole.log(Date.now());\n"), []);
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "(t) => t.mock.timers.enable({ apis: ['setTimeout'] });\nsetTimeout(() => {}, 10);\n"), []);
  assert.deepStrictEqual(await ruleIds(TEST_FILE, "globalThis.Date = class {};\nconsole.log(Date.now());\n"), []);
});

async function waitIds(file, text) {
  return (await ruleIds(file, text)).filter((id) => id === 'local/no-fixed-wait');
}

test('local/no-fixed-wait refuses a sleep, Bun.sleep, setInterval and an assert on elapsed ms', async () => {
  const refused = ['local/no-fixed-wait'];
  assert.deepStrictEqual(await waitIds(TEST_FILE, "await sleep(500);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "await delay(50);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "await Bun.sleep(10);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "setInterval(() => {}, 10);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "assert.ok(elapsed < 100);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "assert.ok(Date.now() - start >= LIMIT);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "expect(msElapsed).toBeLessThan(100);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "t.assert.ok(elapsed < budget);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "assert.ok(performance.now() - t0 < 5);\n"), refused);
  assert.deepStrictEqual(await waitIds(TEST_FILE, "globalThis.setInterval(() => {}, 10);\nBun.sleepSync(5);\n"), [...refused, ...refused]);
});

test('local/no-fixed-wait allows waiting for an event, and files outside relay/test', async () => {
  assert.deepStrictEqual(await waitIds(TEST_FILE, "await once(emitter, 'settled');\nassert.equal(count, 3);\nawait sleep(ms);\n"), []);
  assert.deepStrictEqual(await waitIds('relay/example.ts', "await sleep(500);\n"), []);
});
