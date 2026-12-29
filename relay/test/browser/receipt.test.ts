// The Receipt button in the Claude Code panel (office/terminal.js): for a running session it lists what the session was
// given, one row for each part with its kind, name, size, the start of its hash, how it was delivered and whether it
// loaded, as the relay's receipt for that session says (relay/receipt.ts). A part that did not load says why and is marked.
// The second click hides it. WebGL off.
import test from 'node:test';
import assert from 'node:assert';
import { makeRepo } from '../helpers.ts';
import { office, pageTest } from './page.ts';

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());

pageTest('Receipt lists each part of a running session as its receipt says, marks the one that did not load, and a second click hides it', () => o, async (p) => {
  const { R } = o;
  const s = (await R.call('POST', '/terminals', { cwd: makeRepo(R.home, 'receipt-repo') })).body;
  const made = (await R.call('GET', '/terminals/' + s.id + '/receipt')).body.receipt;
  assert.ok(made.parts.length >= 2 && made.parts.some((x) => !x.loaded), 'the receipt has parts, and the repo has no CLAUDE.md');
  const who = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === s.id).who;
  await p.open();
  const page = p.page;
  await page.locator('#cards .desk', { has: page.locator('b', { hasText: new RegExp('^' + who + '$') }) }).locator('.hit').click();
  const btn = page.locator('#cc-receipt-btn'), box = page.locator('#cc-receipt');
  await btn.waitFor({ state: 'visible' });
  assert.strictEqual(await box.isHidden(), true);
  await btn.click();
  await box.waitFor({ state: 'visible' });
  const got = (await R.call('GET', '/terminals/' + s.id + '/receipt')).body.receipt;
  assert.strictEqual(await box.locator('p').innerText(), 'Model ' + got.model + ', Claude Code ' + (got.claudeVersion || 'unknown') + ', ' + got.parts.length + ' parts. Loaded means delivered and readable, not read by the model.');
  const rows = await box.locator('table tr').evaluateAll((trs: HTMLTableRowElement[]) => trs.map((tr) => ({ cells: Array.from(tr.cells).map((c) => c.textContent), state: tr.dataset.state || null })));
  assert.deepStrictEqual(rows, got.parts.map((x) => ({ cells: [x.kind, x.name, x.bytes + ' bytes', x.sha256.slice(0, 12), x.how, x.loaded ? 'loaded' : 'NOT loaded: ' + (x.why || '')], state: x.loaded ? null : 'off' })));
  assert.ok(rows.some((r) => r.state === 'off' && /^NOT loaded: ./.test(r.cells[5])), 'a part that did not load says why');
  assert.ok(rows.some((r) => r.state === null && r.cells[5] === 'loaded'), 'a part that loaded says so');
  await btn.click();
  await box.waitFor({ state: 'hidden' });
  assert.deepStrictEqual(p.errors, []);
});
