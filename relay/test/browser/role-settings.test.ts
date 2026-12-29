// Each role's model and skills in Settings on the room page (relay/test/browser/page.ts, WebGL off):
// a model box saves what you type, and a skills list says which skills are not found here.
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { office, pageTest } from './page.ts';
import { makeRepo, until } from '../helpers.ts';

let o;
test.before(async () => { o = await office({ scene: false, env: { CLAUDE_CONFIG_DIR: path.join(os.tmpdir(), 'no-claude-' + process.pid) } }); });
test.after(() => o && o.stop());
const get = () => o;

pageTest('a role\'s model saves from Settings, and its skills say which are missing', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.click('#cc-settings');
  await page.locator('#settings[open]').waitFor();
  await page.click('#set-tab-roles');
  const model = page.locator('#set-cfg-roles input[aria-label="The PM: model"]');
  assert.strictEqual(await model.inputValue(), '', 'every model starts empty');
  assert.strictEqual(await model.getAttribute('list'), 'set-models', 'it suggests opus, sonnet and haiku');
  await model.fill('sonnet');
  await model.press('Enter');
  await page.locator('#settings-said', { hasText: 'Saved.' }).waitFor();
  const pm = (await o.R.call('GET', '/settings')).body.settings.find((s) => s.name === 'pmModel');
  assert.deepStrictEqual([pm.value, pm.from], ['sonnet', 'page']);
  // The test's Claude Code folder has no plugins, so every skill on the Dev's list is not found.
  const extra = page.locator('#set-cfg-roles input[aria-label="Devs: extra skills"]');
  assert.strictEqual(await extra.inputValue(), 'mattpocock-skills:codebase-design, pstack:principle-prove-it-works');
  const row = page.locator('#set-cfg-roles .set-row', { has: page.locator('input[aria-label="Devs: extra skills"]') });
  assert.match(await row.locator('.set-from').innerText(), /missing: mattpocock-skills:codebase-design, pstack:principle-prove-it-works/);
  assert.deepStrictEqual(p.errors, []);
});

function installed(skillsByPlugin) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-claude-')));
  const list = {}, enabled = {};
  for (const [id, names] of Object.entries<any>(skillsByPlugin)) {
    const at = path.join(dir, 'plugins', 'cache', id.split('@')[1], id.split('@')[0], '1.0.0');
    for (const n of names) {
      fs.mkdirSync(path.join(at, 'skills', n), { recursive: true });
      fs.writeFileSync(path.join(at, 'skills', n, 'SKILL.md'), '---\nname: ' + n + '\ndescription: a skill\n---\n');
    }
    list[id] = [{ scope: 'user', installPath: at, version: '1.0.0' }];
    enabled[id] = true;
  }
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: list }));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: enabled }));
  return dir;
}

let withSkills, claudeDir;
test.before(async () => {
  claudeDir = installed({ 'mattpocock-skills@claude-plugins-official': ['implement', 'diagnosing-bugs', 'pr', 'code-review', 'codebase-design'], 'pstack@cursor-plugins': ['blast-radius', 'sharpen', 'recall'], 'extras@somewhere': ['zzz-extra'] });
  withSkills = await office({ scene: false, env: { CLAUDE_CONFIG_DIR: claudeDir, RELAY_WIP_LIMIT: '5' } });
});
test.after(async () => { if (withSkills) await withSkills.stop(); if (claudeDir) fs.rmSync(claudeDir, { recursive: true, force: true }); });

pageTest('the coded skills show and cannot be removed, and an extra skill typed in the field reaches the brief', () => withSkills, async (p) => {
  await p.open();
  const page = p.page, R = withSkills.R;
  await page.click('#cc-settings');
  await page.locator('#settings[open]').waitFor();
  await page.click('#set-tab-roles');
  const list = page.locator('#set-cfg-roles ul[aria-label="Devs: coded skills"]');
  assert.deepStrictEqual(await list.locator('li').allInnerTexts(), ['mattpocock-skills:implement', 'mattpocock-skills:diagnosing-bugs', 'mattpocock-skills:code-review', 'pstack:blast-radius', 'mattpocock-skills:pr']);
  assert.strictEqual(await list.locator('input, button, textarea, [contenteditable]').count(), 0, 'no way to edit or remove a coded skill');
  assert.strictEqual(await page.locator('#set-cfg-roles ul[aria-label="Reviewers: coded skills"] li').count(), 2);
  const extra = page.locator('#set-cfg-roles input[aria-label="Devs: extra skills"]');
  await extra.fill('extras:zzz-extra');
  await extra.press('Enter');
  await page.locator('#settings-said', { hasText: 'Saved.' }).waitFor();
  assert.strictEqual(await list.locator('li').count(), 5, 'a coded skill stays when the extras change');
  assert.strictEqual((await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'devExtraSkills').value, 'extras:zzz-extra');
  await extra.fill('extras:zzz-extra verfy nope:absent');
  await extra.press('Enter');
  const from = page.locator('#set-cfg-roles .set-row', { has: page.locator('input[aria-label="Devs: extra skills"]') }).locator('.set-from');
  await page.locator('#set-cfg-roles .set-from', { hasText: 'verfy' }).waitFor();
  const said = await from.innerText();
  assert.match(said, /missing: verfy \(repo skill, not found in this checkout\), nope:absent \(the brief leaves them out\)/);
  assert.doesNotMatch(said, /nope:absent \(repo skill/, 'a plugin name is not called a repo skill');
  assert.match(said, /installed: extras:zzz-extra/);
  await extra.fill('extras:zzz-extra');
  await extra.press('Enter');
  await page.locator('#set-cfg-roles .set-row', { has: page.locator('input[aria-label="Devs: extra skills"]') }).locator('.set-from', { hasNotText: 'verfy' }).waitFor();
  const task = (await R.call('POST', '/tasks', { title: 'Extra skill', repo: makeRepo(R.home) })).body.task;
  const brief = await until(async () => { const v = (await R.screen(task.owner.terminal)).replace(/\s+/g, ' '); const i = v.indexOf('--append-system-prompt '); const b = i >= 0 && v.slice(i); return b && /GOT\[Your task is to build[^\]]*\]/.test(v) && /Use these skills where they fit: [^.]*\./.test(b) && b; }, 'the whole brief in the flag, with the skills sentence');
  assert.match(brief, /Use these skills where they fit: [^.]*extras:zzz-extra/, brief);
  assert.ok(brief.includes('run mattpocock-skills:implement'), 'the coded skills are still named');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a role\'s skill steps change from Settings, survive a reload, Reset restores them, and a missing skill reads as left out', () => withSkills, async (p) => {
  await p.open();
  const page = p.page, R = withSkills.R;
  const open = async () => { await page.click('#cc-settings'); await page.locator('#settings[open]').waitFor(); await page.click('#set-tab-roles'); };
  await open();
  const start = page.locator('#set-cfg-roles input[aria-label="Devs: step 1 skill"]');
  assert.strictEqual(await start.inputValue(), 'mattpocock-skills:implement');
  const tdd = page.locator('#set-cfg-roles .set-step', { has: page.locator('input[aria-label="Devs: step 2 skill"]') });
  assert.match(await tdd.innerText(), /left out of the brief: not installed here/, 'tdd is not installed in this test\'s Claude folder');
  const own = page.locator('#set-cfg-roles .set-step', { has: page.locator('input[aria-label="Devs: step 1 skill"]') });
  assert.doesNotMatch(await own.innerText(), /left out/);
  assert.match(await own.innerText(), /Starts the session/);
  await start.fill('pstack:recall');
  await start.press('Enter');
  await page.locator('#settings-said', { hasText: 'Saved.' }).waitFor();
  const dev = async () => (await R.call('GET', '/settings')).body.settings.find((s) => s.name === 'devSteps');
  assert.strictEqual((await dev()).value[0].skill, 'pstack:recall');
  assert.strictEqual((await dev()).from, 'page');
  await page.reload();
  await p.open();
  await open();
  assert.strictEqual(await page.locator('#set-cfg-roles input[aria-label="Devs: step 1 skill"]').inputValue(), 'pstack:recall', 'it shows after a reload');
  const row = page.locator('#set-cfg-roles .set-row', { has: page.locator('input[aria-label="Devs: step 1 skill"]') });
  await row.locator('.set-reset').click();
  await until(async () => (await dev()).from === 'default', 'the default is back');
  assert.strictEqual((await dev()).value[0].skill, 'mattpocock-skills:implement');
  await until(async () => (await page.locator('#set-cfg-roles input[aria-label="Devs: step 1 skill"]').inputValue()) === 'mattpocock-skills:implement', 'the panel shows the default');
  assert.deepStrictEqual(p.errors, []);
});
