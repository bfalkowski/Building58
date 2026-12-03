// The lint rules in eslint.config.js, run on a small example of each kind. An example that stops failing means a rule was loosened.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { ESLint } = require('eslint');

const ROOT = path.resolve(__dirname, '..', '..');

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
