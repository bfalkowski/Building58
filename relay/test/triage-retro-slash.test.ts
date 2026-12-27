// The PM's pre-start check, the PM's board sort and the manager's weekly retro start with the slash command of
// their skill when it is person-only and installed, and are plain text when it is not (relay/skills.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'triage-retro-')));
process.env.RELAY_STATE_DIR = path.join(dir, 'state');
process.env.CLAUDE_CONFIG_DIR = path.join(dir, 'claude');
process.env.RELAY_PM_CHECK_MS = '60000';
const terminal = require('./fake-module.ts').swappable('terminal.ts');
const { fake } = require('./fake-module.ts');
const tickets = require('./fake-module.ts').swappable('tickets.ts');
const pmCheck = require('../pm-check.ts');
const code = require('../pm-check-code.ts');
const pmSort = require('../pm-sort.ts');
const retro = require('../manager-retro.ts');

let runs = 0;
const CH = 'room';
const PM = { id: 'pm1', role: 'pm', startedAt: '2026-11-25T10:00:00Z', sessionId: 's1' };
const MANAGER = { id: 'm1', role: 'manager', startedAt: '2026-11-25T10:00:00Z', sessionId: 's2' };
const ticket = { id: '225', createdAt: '2026-11-25T09:00:00Z', title: 'Ticket 225', status: 'ready', body: 'Do it.' };
code.seed(ticket, { merged: [], log: [] });

function install(skills) {
  fs.rmSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true, force: true });
  const at = path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'cache', 'claude-plugins-official', 'mattpocock-skills', '1.0.0');
  for (const [name, front] of Object.entries(skills)) {
    fs.mkdirSync(path.join(at, 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(at, 'skills', name, 'SKILL.md'), '---\nname: ' + name + '\n' + front + 'description: a skill\n---\n\nWhat to do.\n');
  }
  fs.mkdirSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins'), { recursive: true });
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'mattpocock-skills@claude-plugins-official': [{ scope: 'user', installPath: at, version: '1.0.0' }] } }));
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ enabledPlugins: { 'mattpocock-skills@claude-plugins-official': true } }));
}

async function typed(t) {
  const out: Record<string, any> = {};
  const real = { all: terminal.all, list: tickets.listAll };
  terminal.all = () => [PM, MANAGER];
  fake('delivery.ts', { save: (channel, d) => { out[d.key] = d.text; }, drop: () => {}, promptOnce: (channel, id, text) => { out['retro'] = text; } });
  tickets.listAll = async () => [ticket];
  t.after(() => { Object.assign(terminal, { all: real.all }); fake('delivery.ts', {}); tickets.listAll = real.list; pmCheck.forget(); });
  pmCheck.forget(); require('../pm-check-prs.ts').seed([]);
  assert.deepStrictEqual(await pmSort.ask(CH), { done: true, sent: true });
  assert.ok(pmCheck.consult(CH, ticket, [ticket]).wait);
  assert.strictEqual((await retro.start(CH, Date.now() + 1e9 * ++runs, 'a test', {})).started, true);
  return out;
}

test('the check, the sort and the retro start with their skill\'s slash command when it is person-only', async (t) => {
  install({ triage: 'disable-model-invocation: true\n', retro: 'disable-model-invocation: true\n' });
  const out = await typed(t);
  assert.ok(out['pm-check 225'].startsWith('/mattpocock-skills:triage PM check from the relay'), out['pm-check 225'].slice(0, 80));
  assert.ok(out['pm-sort'].startsWith('/mattpocock-skills:triage PM sort from the relay'), out['pm-sort'].slice(0, 80));
  assert.ok(out.retro.startsWith('/mattpocock-skills:retro Weekly retro. '), out.retro.slice(0, 80));
  assert.strictEqual(out.retro.split('/mattpocock-skills:retro').length, 2, 'the skill the command loaded is not asked for again');
});

test('with the skill not person-only, or not installed, the message has no slash command', async (t) => {
  install({ triage: '', retro: '' });
  const out = await typed(t);
  assert.ok(out['pm-check 225'].startsWith('PM check from the relay'));
  assert.ok(out['pm-sort'].startsWith('PM sort from the relay'));
  assert.ok(out.retro.startsWith('Weekly retro. '));
  assert.ok(out.retro.includes('read the skill\'s SKILL.md'), 'the file fallback stays in the text');
});
