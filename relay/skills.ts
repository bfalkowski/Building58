// The model and the skills each role runs with, set in Settings (relay/config.ts, the Models and
// skills group). A role is 'lead', 'dev', 'reviewer', 'pm', 'manager', 'coo' or 'security'.
//
// A model setting is a Claude Code model name or alias, such as opus or claude-sonnet-4-5. Empty means
// no --model flag, so the session runs on the person's own default. relay/terminal.ts adds it only when
// it starts a new session for that role, never on --resume.
//
// A role's skills are its coded ones (STEPS, without optional) and the extra ones typed in Settings, by
// their plugin name, such as mattpocock-skills:tdd. Each role's brief
// gets one paragraph that names those that are installed on this computer, each at the
// step it belongs to (STEPS), the rest where they fit, and none
// if there are none (article 6 of docs/constitution.md). A skill on a list that is not installed is
// left out of every brief, and #office says once which ones are missing and how to install them.
//
// A review starts with the reviewer's first step typed in as a slash command, as a Dev starts with implement:
// slash(role, name, { any: true }) names an installed skill even when a session could call it, and startWith
// puts its command before the text. A brief told its step was typed leaves out "Start by running" for it and
// keeps the step's note.
// A Dev's ticket of kind bug, flaky or jam starts with tdd typed in, and not implement (FIX_KINDS, relay/tasks.ts briefing):
// slash(role, name, { always: true }) names the skill even when it is not on the role's list, and brief(role, { without })
// leaves one skill out of the paragraph, so implement's step is not told twice. When tdd is not installed, implement starts it as before.
//
// What is installed comes from Claude Code's own files, read and never written:
//   ~/.claude/plugins/installed_plugins.json   each plugin (name@marketplace) and the folder it is in
//   ~/.claude/settings.json, enabledPlugins     a plugin set to false there is turned off
// A plugin's skills are the folders under its skills/ folder (up to three deep) that hold a SKILL.md.
// A name with no plugin, such as verify, is a repo skill, read from the checkout's .claude/skills when a brief
// is made for that checkout. A repo can also swap the skill at one step in .claude/skill-sets.json, in a named
// skill set. A run is given one set, and the brief, then the task, name it, so runs can be compared.
// CLAUDE_CONFIG_DIR moves ~/.claude, as it does for Claude Code. The list is kept until one of those two
// files changes, so a brief costs two stats.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';

const ROLES = ['lead', 'dev', 'reviewer', 'pm', 'manager', 'coo', 'security'];
const MODEL = /^[A-Za-z0-9][A-Za-z0-9.[\]-]{0,63}$/;
const SKILL = /^[A-Za-z0-9][\w.-]{0,63}(:[A-Za-z0-9][\w.-]{0,63})?$/;
const MAX_SKILLS = 12, MAX_SKILLS_TEXT = 400;
const FOR = { tdd: 'new behavior, or a bug a test can catch', 'diagnosing-bugs': 'a bug', 'codebase-design': 'a change of structure' };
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
const LINE = { dev: 'the PR body', reviewer: 'each review comment' };
const SELF_REVIEW = ' Fix what it finds. Start another PR body line "Self-review: " with what you checked and fixed, or "nothing found".';

const modelOk = (v) => typeof v === 'string' && (v === '' || MODEL.test(v));
function names(v) {
  if (typeof v !== 'string' || v.length > MAX_SKILLS_TEXT) return null;
  const out = v.split(/[\s,]+/).filter(Boolean);
  if (out.length > MAX_SKILLS || !out.every((n) => SKILL.test(n))) return null;
  return [...new Set(out)];
}
const skillsOk = (v) => names(v) !== null;
const wanted = (role) => [...new Set([...coded(role), ...(names(require('./config.ts').get(role + 'ExtraSkills')) || [])])];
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
  try { head = fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8').slice(0, 4000); } catch (e) { /* a folder with no readable SKILL.md */ }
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

function repoSkills(repo) {
  const out = new Map();
  if (typeof repo !== 'string' || !repo) return out;
  for (const d of skillDirs(path.join(repo, '.claude', 'skills'), 3)) {
    const s = skillOf(d);
    if (SKILL.test(s.name) && !s.name.includes(':')) out.set(s.name, { manual: s.manual, file: s.file });
  }
  return out;
}

const BUILT_IN = 'plugins';
function repoSets(repo) {
  const raw = (typeof repo === 'string' && repo && readJson(path.join(repo, '.claude', 'skill-sets.json'))) || {};
  const sets = Object.create(null);
  for (const [name, byRole] of Object.entries(raw.sets && typeof raw.sets === 'object' ? raw.sets : {})) {
    if (!SKILL.test(name) || name.includes(':') || name === BUILT_IN || !byRole || typeof byRole !== 'object') continue;
    const set = Object.create(null);
    for (const [role, steps] of Object.entries(byRole)) {
      if (!ROLES.includes(role) || !steps || typeof steps !== 'object') continue;
      for (const [step, to] of Object.entries(steps)) if (typeof to === 'string' && SKILL.test(to)) set[role + '.' + step] = to;
    }
    sets[name] = set;
  }
  return { sets, def: typeof raw.default === 'string' && Object.hasOwn(sets, raw.default) ? raw.default : BUILT_IN };
}
function setFor(repo, want) {
  const { sets, def } = repoSets(repo);
  const name = typeof want === 'string' && (want === BUILT_IN || (Object.hasOwn(sets, want))) ? want : def;
  return { name, steps: name === BUILT_IN ? {} : sets[name] };
}

const state = (n) => { const s = installed().skills.get(n); return { name: n, installed: !!s || !n.includes(':'), manual: !!(s && s.manual) }; };
const aboutOf = (role) => (v) => ({ skills: (names(v) || []).map(state), coded: coded(role).map(state) });

const IMPLEMENT = 'mattpocock-skills:implement', TO_TICKETS = 'mattpocock-skills:to-tickets', TRIAGE = 'mattpocock-skills:triage', RETRO_SKILL = 'mattpocock-skills:retro', REVIEW = 'mattpocock-skills:code-review', TDD = 'mattpocock-skills:tdd';
const FIX_KINDS = ['bug', 'flaky', 'jam'];
function slash(role, full, opts?) {
  const skill = full.split(':').pop();
  const { repo, set, any, always } = opts || {};
  const have = new Map([...installed().skills, ...repoSkills(repo)]);
  const name = always ? full : wanted(role).find((n) => n === full);
  const to = setFor(repo, set).steps[role + '.' + skill];
  const use = name && to && have.has(to) ? to : name;
  return use && have.has(use) && (any || have.get(use).manual) ? use : null;
}
const startWith = (name, text) => (name ? '/' + name + ' ' : '') + text;

function brief(role, opts?) {
  const { repo, set, started, without } = opts || {};
  const here = repoSkills(repo);
  const have = new Map([...installed().skills, ...here]);
  const swaps = setFor(repo, set).steps;
  const list = wanted(role).filter((n) => have.has(n) && n !== without);
  if (!list.length) return '';
  const short = (n) => n.split(':').pop();
  const label = (n) => (have.get(n).manual ? n + ' (it cannot be called, so read ' + have.get(n).file + ' and follow it)' : n);
  const steps = (STEPS[role] || []).map((st) => {
    const name = list.find((n) => short(n) === st.skill), to = swaps[role + '.' + st.skill];
    return { st, name, use: name && to && have.has(to) ? to : name };
  }).filter((x) => x.name);
  const stepped = new Set(steps.map((x) => x.name));
  const typed = steps.filter((x) => x.use === started && x.st.note && role === 'reviewer');
  steps.splice(0, steps.length, ...steps.filter((x) => x.use !== started));
  const groups = [];
  for (const { st, use } of steps) {
    const g = groups.find((x) => x.when === st.when) || groups[groups.push({ when: st.when, items: [] }) - 1];
    g.items.push(label(use) + (st.note || ''));
  }
  const fits = list.filter((n) => !stepped.has(n) && !steps.some((x) => x.use === n) && n !== started);
  const word = (n) => { const why = role === 'dev' && FOR[short(n)]; return why ? n + ' (for ' + why + ')' : n; };
  const called = fits.filter((n) => !have.get(n).manual).map(word);
  const read = fits.filter((n) => have.get(n).manual).map((n) => word(n) + ' at ' + have.get(n).file);
  return typed.map((x) => ' ' + x.use + ' is typed for you' + x.st.note + '.').join('') +
    (groups.length ? ' ' + groups.map((g) => g.when + ' ' + g.items.join(', then ') + '.').join(' ') : '') +
    (called.length ? ' Use these skills where they fit: ' + called.join(', ') + '.' : '') +
    (read.length ? ' These skills cannot be called, so read the file of each and follow it where it fits: ' + read.join('; ') + '.' : '') +
    (LINE[role] ? ' Put a line in ' + LINE[role] + ' that starts "Skills run: " and lists the skills you ran, or says "Skills run: none".' + (started && role === 'dev' ? ' The command typed for you counts as run: list it.' : '') : '') +
    (role === 'dev' && list.includes('mattpocock-skills:code-review') ? SELF_REVIEW : '') +
    ' If one is not installed or cannot be called or read, carry on without it. Where a skill and CLAUDE.md or the constitution differ, the repo\'s rules win. ';
}

function missingText() {
  const { skills, plugins } = installed();
  const missing = [...new Set(ROLES.flatMap(wanted))].filter((n) => n.includes(':') && !skills.has(n)).sort();
  if (!missing.length) return '';
  const pins = require('./plugins.ts').list();
  const how = [...new Set(missing.map((n) => n.includes(':') ? n.split(':')[0] : null).filter((p) => p && !plugins.has(p)))].map((p) => {
    const k = pins.plugins.find((x) => x.name === p);
    if (!k) return '/plugin install ' + p;
    const add = k.marketplace !== 'claude-plugins-official' && pins.marketplaces[k.marketplace];
    return (add ? '/plugin marketplace add ' + add + ', then ' : '') + '/plugin install ' + p + '@' + k.marketplace;
  });
  const fix = how.length ? ' To install, type in Claude Code: ' + how.join('; ') + '.' : ' Their plugins are installed, so update them, or take the names off the list.';
  const head = 'Skills in Settings that are not installed, so briefs leave them out and sessions carry on without them.' + fix + ' Missing: ';
  let shown = missing.join(', ');
  for (let n = missing.length - 1; head.length + shown.length > 490 && n > 0; n--) shown = missing.slice(0, n).join(', ') + ' and ' + (missing.length - n) + ' more';
  return head + shown + '.';
}
const inContainer = () => (process.env.RELAY_IN_CONTAINER ? process.env.RELAY_IN_CONTAINER === '1' : fs.existsSync('/.dockerenv'));

function lacking() {
  if (process.env.RELAY_NEEDS_SKILLS === '0') return null;
  const pl = require('./plugins.ts');
  const { skills: have, plugins } = installed(), dir = claudeDir();
  const roles = ROLES.map((role) => ({ role, names: wanted(role).filter((n) => n.includes(':') && !have.has(n)) })).filter((r) => r.names.length);
  const pins = pl.list().plugins;
  const need = [...new Set(roles.flatMap((r) => r.names.map((n) => (n.includes(':') ? n.split(':')[0] : null))).filter((p) => p && !plugins.has(p)))]
    .map((p) => { const k = pins.find((x) => x.name === p); return k ? pl.idOf(k) : p; });
  const differs = pl.differs(pl.installedIn(dir));
  if (!roles.length && !differs.length) return null;
  return { roles, commands: pl.commands(need, pl.knownMarkets(dir), inContainer()), differs };
}
const said = new Map();
function notice(channel) {
  const text = missingText();
  if (!text || said.get(channel) === text) return;
  said.set(channel, text);
  try { require('./chat.ts').announce(channel, text); } catch (e) { console.error('Could not say which skills are missing: ' + e.message); }
}

function roleOf(body, own, lead) {
  if (lead) return 'lead';
  if (body.task) return 'dev';
  if (body.role === 'reviewer' || (own && own.reviewOf)) return 'reviewer';
  return ['pm', 'manager', 'coo', 'security'].includes(body.role) ? body.role : null;
}
function modelArgs(role) {
  if (!role) return [];
  const m = require('./config.ts').get(role + 'Model');
  return m && MODEL.test(m) ? ['--model', m] : [];
}

const setName = (repo, set) => setFor(repo, set).name;

export { REVIEW, TDD, FIX_KINDS, IMPLEMENT, TO_TICKETS, TRIAGE, RETRO_SKILL, slash, startWith, BUILT_IN, repoSkills, repoSets, setName, STEPS, coded, wanted, migrate, ROLES, MODEL, modelOk, skillsOk, names, installed, aboutOf, brief, missingText, lacking, notice, roleOf, modelArgs };
