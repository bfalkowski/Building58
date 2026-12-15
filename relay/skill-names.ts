// The names a role's skills and model may have, the skills each role runs by code (STEPS), and what is
// installed on this computer. It imports no other relay file, so relay/config.ts can read it while it loads:
// config.ts checks the Models and skills settings with it, and relay/skills.ts builds the briefs on it.
// What is installed comes from Claude Code's own files, read and never written (see relay/skills.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as pluginsModule from './plugins.ts';

const ROLES = ['lead', 'dev', 'reviewer', 'pm', 'manager', 'coo', 'security'];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.[\]-]{0,63}$/;
const SKILL = /^[A-Za-z0-9][\w.-]{0,63}(:[A-Za-z0-9][\w.-]{0,63})?$/;
const MAX_SKILLS = 12, MAX_SKILLS_TEXT = 400;
const RETRO = { skill: 'retro', plugin: 'mattpocock-skills', when: 'For a pattern ticket (the same jam more than once), run', note: ' on the session logs, and end with proposed checks, rules or brief changes, filed as tickets' };
const STEPS = {
  dev: [
    { skill: 'implement', plugin: 'mattpocock-skills', when: 'For the whole build, run', note: ' (it runs tdd at agreed seams, the full suite at the end)' },
    { skill: 'tdd', plugin: 'mattpocock-skills', optional: true, when: 'Before you write code, run', note: ' (for a code change)' },
    { skill: 'diagnosing-bugs', plugin: 'mattpocock-skills', when: 'When a test fails and the cause is not clear, run' },
    { skill: 'code-review', plugin: 'mattpocock-skills', when: 'Before you open the PR, run', note: ' on your own diff against the ticket and CODING_STANDARDS.md' },
    { skill: 'blast-radius', plugin: 'pstack', when: 'Before you open the PR, run' },
    { skill: 'pr', plugin: 'mattpocock-skills', when: 'Before you open the PR, run', note: ' for the PR body' }
  ],
  reviewer: [
    { skill: 'code-review', plugin: 'mattpocock-skills', when: 'Start by running', note: ' with the ticket body as its spec (bun ' + path.join(import.meta.dirname, 'ticket.ts') + ' show, then the number the PR title starts with). Give it this room\'s rules to check: a route change needs its row in relay/api-routes.json and its schema in relay/api-schemas.ts, the PR needs evidence from a real run, and one ticket is one PR' },
    { skill: 'blast-radius', plugin: 'pstack', when: 'Start by running', note: ' on the diff' }
  ],
  pm: [
    { skill: 'sharpen', plugin: 'pstack', when: 'When you check a ticket, run', note: ' on it' },
    { skill: 'triage', plugin: 'mattpocock-skills', when: 'On every Triage ticket in the board sort, and before a ticket starts, run' },
    { skill: 'to-tickets', plugin: 'mattpocock-skills', when: 'When an idea becomes tickets, run', note: ' (file each blocking edge with ticket.ts create --blocked-by or ticket.ts blockers)' },
    { skill: 'grill-with-docs', plugin: 'mattpocock-skills', when: 'For an idea too big for a few tickets, run', note: ' (put what it would write in the ticket body, not in files)' },
    { skill: 'to-spec', plugin: 'mattpocock-skills', when: 'For an idea too big for a few tickets, run' }
  ],
  lead: [{ skill: 'recall', plugin: 'pstack', when: 'At the start of each look, run' }, RETRO],
  manager: [RETRO]
};
const coded = (role) => (STEPS[role] || []).filter((st) => !st.optional).map((st) => st.plugin + ':' + st.skill);
const modelOk = (v) => typeof v === 'string' && (v === '' || MODEL.test(v));
function names(v) {
  if (typeof v !== 'string' || v.length > MAX_SKILLS_TEXT) return null;
  const out = v.split(/[\s,]+/).filter(Boolean);
  if (out.length > MAX_SKILLS || !out.every((n) => SKILL.test(n))) return null;
  return [...new Set(out)];
}
const skillsOk = (v) => names(v) !== null;
function migrate(role, old) {
  const have = new Set(coded(role));
  return (names(old) || []).filter((n) => !have.has(n)).join(', ');
}
const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch (e) { return 0; } };

function skillDirs(dir, depth) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return []; }
  if (entries.some((e) => e.isFile() && e.name === 'SKILL.md')) return [dir];
  if (!depth) return [];
  return entries.filter((e) => e.isDirectory()).flatMap((e) => skillDirs(path.join(dir, e.name), depth - 1));
}
function skillOf(dir) {
  let head = '';
  try { head = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').slice(0, 4000); } catch (e) { head = ''; }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(head);
  const field = (k) => { const m = front && new RegExp('^' + k + ':\\s*(.+)$', 'm').exec(front[1]); return m ? m[1].trim().replace(/^["']|["']$/g, '') : null; };
  return { name: field('name') || path.basename(dir), manual: field('disable-model-invocation') === 'true', file: path.resolve(dir, 'SKILL.md') };
}

let cache = { key: null, skills: new Map(), plugins: new Map() };
function installed() {
  const dir = claudeDir(), list = path.join(pluginsModule.pluginsDir(process.env), 'installed_plugins.json'), settings = path.join(dir, 'settings.json');
  const key = list + ' ' + mtime(list) + ' ' + mtime(settings);
  if (cache.key === key) return cache;
  const skills = new Map(), plugins = new Map();
  const all = (readJson(list) || {}).plugins || {};
  const enabled = (readJson(settings) || {}).enabledPlugins || {};
  for (const [id, raw] of Object.entries(all)) {
    if (enabled[id] === false) continue;
    const plugin = id.split('@')[0];
    for (const at of [].concat(raw)) {
      if (!at || typeof at.installPath !== 'string') continue;
      plugins.set(plugin, id);
      for (const d of skillDirs(path.join(at.installPath, 'skills'), 3)) {
        const s = skillOf(d);
        skills.set(plugin + ':' + s.name, { manual: s.manual, file: s.file });
      }
    }
  }
  cache = { key, skills, plugins };
  return cache;
}
const state = (n) => { const s = installed().skills.get(n); return { name: n, installed: !!s || !n.includes(':'), manual: !!(s && s.manual) }; };
const aboutOf = (role) => (v) => ({ skills: (names(v) || []).map(state), coded: coded(role).map(state) });

export { ROLES, MODEL, SKILL, MAX_SKILLS, MAX_SKILLS_TEXT, RETRO, STEPS, coded, modelOk, names, skillsOk, migrate, claudeDir, readJson, mtime, skillDirs, skillOf, installed, state, aboutOf };
