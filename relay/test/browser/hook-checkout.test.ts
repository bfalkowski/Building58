// The warning under the room bar when the global hooks run office-hook.ts from another checkout than the
// relay's own (T-57). It shows the command to run, never the key, and goes away once they match.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import path from 'path';
import assert from 'node:assert';
import test from 'node:test';
import { ROOT } from '../helpers.ts';
const { office, pageTest, until } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());

const settings = (script) => {
  const file = path.join(o.R.home, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const h = { type: 'command', command: 'OFFICE_RELAY_KEY=secret-hook-key node ' + script, async: true };
  fs.writeFileSync(file, JSON.stringify({ hooks: { SessionStart: [{ hooks: [h] }] } }));
};

pageTest('the room bar warns about hooks from another checkout, with the command and no key', () => o, async (p) => {
  await p.open();
  assert.strictEqual(await p.page.locator('#cc-hooks-warn').isVisible(), false, 'no global hooks, no warning');

  settings('/old/building58-worker-sessions/relay/office-hook.ts');
  const warn = p.page.locator('#cc-hooks-warn');
  await warn.waitFor();  // the panel reads /terminals every 2 seconds
  const text = await warn.innerText();
  assert.match(text, /\/old\/building58-worker-sessions\/relay\/office-hook\.ts/);
  assert.ok(text.includes('cd ' + fs.realpathSync(ROOT) + ' && RELAY_KEY=<your relay key> bun run office:hooks'), text);
  assert.ok(!(await p.page.content()).includes('secret-hook-key'), 'the key never reaches the page');
  assert.strictEqual(await p.page.locator('#office-notes #cc-hooks-warn').count(), 1, 'it shows once, under the room bar');

  settings(path.join(ROOT, 'relay', 'office-hook.ts'));
  await until(p, () => document.getElementById('cc-hooks-warn').hidden);
  assert.deepStrictEqual(p.errors, []);
});
