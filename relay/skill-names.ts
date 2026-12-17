// The names a role's skills and model may have, the skills each role runs by code (STEPS), and what is
// installed on this computer. It imports no other relay file, so relay/config.ts can read it while it loads:
// config.ts checks the Models and skills settings with it, and relay/skills.ts builds the briefs on it.
// addDefaults runs when config.ts loads: a saved step list gains each coded default it has not seen, once (the
// list "stepsSeen" in the settings file records which), so a new default needs no Reset and a step taken off stays off.
// What is installed comes from Claude Code's own files, read and never written (see relay/skills.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROLES = ['lead', 'dev', 'reviewer', 'pm', 'manager', 'coo', 'security'];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.[\]-]{0,63}$/;
const SKILL = /^[A-Za-z0-9][\w.-]{0,63}(:[A-Za-z0-9][\w.-]{0,63})?$/;
const MAX_SKILLS = 12, MAX_SKILLS_TEXT = 400;
const MAX_STEPS = 12, MAX_WHEN = 160, MAX_WHY = 240, MAX_NOTE = 400;
const RETRO = { skill: 'mattpocock-skills:retro', when: 'For a pattern ticket (the same jam more than once), run', note: ' on the session logs, and end with proposed checks, rules or brief changes, filed as tickets', why: 'turns what went wrong into at most a few changes, with evidence' };
const STEPS = {
  dev: [
    { skill: 'mattpocock-skills:implement', start: true, when: 'For the whole build, run', note: ' (it runs tdd at agreed seams, the full suite at the end)', why: 'keeps the work to the ticket and runs tdd and the full suite before a review' },
    { skill: 'mattpocock-skills:tdd', optional: true, when: 'Before you write code, run', note: ' (for a code change)', why: 'a test that fails before the change and passes after it is the evidence the house rules ask for, and it finds the seam to change' },
    { skill: 'mattpocock-skills:diagnosing-bugs', when: 'When a test fails and the cause is not clear, run', why: 'finds the cause of a failing or flaky test instead of a retry, which the house rules forbid' },
    { skill: 'mattpocock-skills:code-review', when: 'Before you open the PR, run', note: ' on your own diff against the ticket and CODING_STANDARDS.md', why: 'catches what breaks the coding standards or misses the ticket before the reviewer does, which saves a review round' },
    { skill: 'pstack:blast-radius', when: 'Before you open the PR, run', why: 'lists what else the change can break, which the PR\'s evidence must name' },
    { skill: 'mattpocock-skills:pr', when: 'Before you open the PR, run', note: ' for the PR body', why: 'writes the PR body in the house form, with the evidence and the Skills run line' }
  ],
  reviewer: [
    { skill: 'mattpocock-skills:code-review', start: true, when: 'Start by running', note: ' with the ticket body as its spec (bun ' + path.join(import.meta.dirname, 'ticket.ts') + ' show, then the number the PR title starts with). Give it this room\'s rules to check: a route change needs its row in relay/api-routes.json and its schema in relay/api-schemas.ts, the PR needs evidence from a real run, and one ticket is one PR', why: 'one review on two axes, the standards and the ticket, so the verdict covers both' },
    { skill: 'pstack:blast-radius', when: 'Start by running', note: ' on the diff', why: 'checks what the diff can break outside the files it touches' }
  ],
  pm: [
    { skill: 'pstack:sharpen', when: 'When you check a ticket, run', note: ' on it', why: 'makes a ticket small and checkable before a Dev starts it' },
    { skill: 'mattpocock-skills:triage', start: true, when: 'On every Triage ticket in the board sort, and before a ticket starts, run', why: 'the same questions for every ticket: still needed, already on main, part of another' },
    { skill: 'mattpocock-skills:to-tickets', when: 'When an idea becomes tickets, run', note: ' (file each blocking edge with ticket.ts create --blocked-by or ticket.ts blockers)', why: 'splits an idea into ordered tickets with their blockers, so two Devs do not collide' },
    { skill: 'mattpocock-skills:grill-with-docs', when: 'For an idea too big for a few tickets, run', note: ' (put what it would write in the ticket body, not in files)', why: 'questions a big idea before any code, so the tickets build the right thing' },
    { skill: 'mattpocock-skills:to-spec', when: 'For an idea too big for a few tickets, run', note: ' (put what it would write in the ticket body, not in files)', why: 'writes the big idea down as a spec before it is split into tickets' }
  ],
  lead: [{ skill: 'pstack:recall', when: 'At the start of each look, run', why: 'brings back what the Lead knew before its memory filled' }, RETRO],
  manager: [{ ...RETRO, start: true }]
};
const stepsDefault = (role) => structuredClone(STEPS[role] || []);
const coded = (role) => stepsDefault(role).filter((st) => !st.optional).map((st) => st.skill);
const oneText = (v, max) => typeof v === 'string' && v.length <= max && !/[\r\n]/.test(v);
function stepsOk(v) {
  if (!Array.isArray(v) || v.length > MAX_STEPS) return false;
  const seen = new Set();
  for (const st of v) {
    if (!st || typeof st !== 'object' || Array.isArray(st) || typeof st.skill !== 'string' || !SKILL.test(st.skill) || seen.has(st.skill)) return false;
    seen.add(st.skill);
    if (!oneText(st.when, MAX_WHEN) || !st.when.trim() || !oneText(st.why, MAX_WHY)) return false;
    if (st.note !== undefined && !oneText(st.note, MAX_NOTE)) return false;
    for (const f of ['start', 'optional']) if (st[f] !== undefined && typeof st[f] !== 'boolean') return false;
    if (Object.keys(st).some((k) => !['skill', 'when', 'why', 'note', 'start', 'optional'].includes(k))) return false;
  }
  return v.filter((st) => st.start).length <= 1;
}
function whysOk(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const entries = Object.entries(v);
  return entries.length <= MAX_SKILLS && entries.every(([k, w]) => SKILL.test(k) && oneText(w, MAX_WHY));
}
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
function addDefaults(saved) {
  const seen = saved.stepsSeen && typeof saved.stepsSeen === 'object' && !Array.isArray(saved.stepsSeen) ? saved.stepsSeen : {};
  let changed = !saved.stepsSeen || seen !== saved.stepsSeen;
  for (const role of ROLES) {
    const defaults = stepsDefault(role).filter((st) => !st.optional);
    const known = new Set(Array.isArray(seen[role]) ? seen[role] : []);
    const list = saved[role + 'Steps'];
    if (stepsOk(list)) {
      const have = new Set(list.map((st) => st.skill));
      const hasStart = list.some((st) => st.start);
      const add = defaults.filter((st) => !known.has(st.skill) && !have.has(st.skill)).map(({ start, ...st }) => (start && !hasStart ? { ...st, start } : st));
      const next = [...list, ...add].slice(0, MAX_STEPS);
      if (next.length !== list.length) { saved[role + 'Steps'] = next; changed = true; }
    }
    const now = defaults.map((st) => st.skill);
    if (now.length !== known.size || now.some((n) => !known.has(n))) changed = true;
    seen[role] = now;
  }
  saved.stepsSeen = seen;
  return changed;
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
  const dir = claudeDir(), list = path.join(dir, 'plugins', 'installed_plugins.json'), settings = path.join(dir, 'settings.json');
  const key = dir + ' ' + mtime(list) + ' ' + mtime(settings);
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
const aboutSteps = (v) => ({ skills: (stepsOk(v) ? v : []).map((st) => state(st.skill)) });

export { addDefaults, ROLES, MODEL, SKILL, MAX_SKILLS, MAX_SKILLS_TEXT, RETRO, STEPS, stepsDefault, stepsOk, whysOk, MAX_WHY, coded, modelOk, names, skillsOk, migrate, claudeDir, readJson, mtime, skillDirs, skillOf, installed, state, aboutOf, aboutSteps };
