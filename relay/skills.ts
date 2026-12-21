// The model and the skills each role runs with, set in Settings (relay/config.ts, the Models and
// skills group). A role is 'lead', 'dev', 'reviewer', 'pm', 'manager', 'coo' or 'security'.
//
// A model setting is a Claude Code model name or alias, such as opus or claude-sonnet-4-5. Empty means
// no --model flag, so the session runs on the person's own default. relay/terminal.ts adds it only when
// it starts a new session for that role, never on --resume.
//
// A role's skills are its steps and the extra ones typed in Settings, by their plugin name, such as
// mattpocock-skills:tdd. A role's steps are the setting <role>Steps (relay/config.ts): a list of { skill, when,
// why, note, start, optional }. Its default is STEPS in relay/skill-names.ts, so a new room works at once, and
// Reset puts it back. The step with start is the skill typed in as the session's first command (start()).
// An optional step shows only when its skill is also in the extras. An extra skill has an optional why in
// <role>ExtraWhy. Each role's brief gets one paragraph with a sentence for each step that is installed on this
// computer, with its when and its "Why: ", then the extras where they fit, and none if there are none (article
// 6 of docs/constitution.md). A skill that is not installed is left out of every brief, and #office says once
// which ones are missing and how to install them. A skill only a person can run (disable-model-invocation) is
// never told to be called: the brief gives its file to read, or the relay types it, and one that nothing names is left out.
//
// A review starts with the reviewer's first step typed in as a slash command, as a Dev starts with implement:
// start(role, opts) types the role's start step (slash, so a callable one is typed only with any, as a review does), and startWith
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
// is made for that checkout, and never for a reviewer, whose checkout is the PR's own files. A repo can also swap the skill at one step in .claude/skill-sets.json, in a named
// skill set. A run is given one set, and the brief, then the task, name it, so runs can be compared.
// CLAUDE_CONFIG_DIR moves ~/.claude, as it does for Claude Code. The list is kept until one of those two
// files changes, so a brief costs two stats.
import fs from 'fs';
import path from 'path';
import { ROLES, MODEL, SKILL, STEPS, coded, modelOk, names, skillsOk, migrate, claudeDir, readJson, skillDirs, skillOf, installed, aboutOf } from './skill-names.ts';
import { oneLine } from './clean.ts';
import * as configModule from './config.ts';
import * as pluginsModule from './plugins.ts';
import * as chatModule from './chat.ts';

const FOR = { tdd: 'new behavior, or a bug a test can catch', 'diagnosing-bugs': 'a bug', 'codebase-design': 'a change of structure' };
const LINE = { dev: 'the PR body', reviewer: 'each review comment' };
const SELF_REVIEW = ' Fix what it finds. Start another PR body line "Self-review: " with what you checked and fixed, or "nothing found".';

const stepsOf = (role) => {
  const v = configModule.get(role + 'Steps');
  return Array.isArray(v) ? structuredClone(v) : [];
};
const startOf = (role) => (stepsOf(role).find((st) => st.start) || {}).skill || null;
const wanted = (role) => [...new Set([...stepsOf(role).filter((st) => !st.optional).map((st) => st.skill), ...(names(configModule.get(role + 'ExtraSkills')) || [])])];


const repoFor = (role, repo) => (role === 'reviewer' ? undefined : repo);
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


const IMPLEMENT = 'mattpocock-skills:implement', TO_TICKETS = 'mattpocock-skills:to-tickets', TRIAGE = 'mattpocock-skills:triage', RETRO_SKILL = 'mattpocock-skills:retro', REVIEW = 'mattpocock-skills:code-review', TDD = 'mattpocock-skills:tdd';
const FIX_KINDS = ['bug', 'flaky', 'jam'];
function slash(role, full, opts?) {
  const skill = full.split(':').pop();
  const { set, any, always } = opts || {};
  const repo = repoFor(role, (opts || {}).repo);
  const have = new Map([...installed().skills, ...repoSkills(repo)]);
  const name = always ? full : wanted(role).find((n) => n === full);
  const to = setFor(repo, set).steps[role + '.' + skill];
  const use = name && to && have.has(to) ? to : name;
  return use && have.has(use) && (any || have.get(use).manual) ? use : null;
}
const startWith = (name, text) => (name ? '/' + name + ' ' : '') + text;

function start(role, opts?) {
  const first = startOf(role);
  return first ? slash(role, first, opts) : null;
}

function brief(role, opts?) {
  const { set, started, without } = opts || {};
  const repo = repoFor(role, (opts || {}).repo);
  const here = repoSkills(repo);
  const have = new Map([...installed().skills, ...here]);
  const swaps = setFor(repo, set).steps;
  const list = wanted(role).filter((n) => have.has(n) && n !== without);
  if (!list.length) return '';
  const short = (n) => n.split(':').pop();
  const label = (n) => (have.get(n).manual ? n + ' (it cannot be called, so read ' + have.get(n).file + ' and follow it)' : n);
  const note = (st) => (st.note && oneLine(st.note) ? ' ' + oneLine(st.note) : '');
  const why = (st) => (st.why ? ' Why: ' + oneLine(st.why).replace(/\.$/, '') + '.' : '');
  const steps = stepsOf(role).map((st) => {
    const name = list.find((n) => n === st.skill), to = swaps[role + '.' + short(st.skill)];
    return { st, name, use: name && to && have.has(to) ? to : name };
  }).filter((x) => x.name);
  const stepped = new Set(steps.map((x) => x.name));
  const typed = steps.filter((x) => x.use === started && x.st.note && role === 'reviewer');
  const told = steps.filter((x) => x.use !== started);
  const fits = list.filter((n) => !stepped.has(n) && !told.some((x) => x.use === n) && n !== started);
  const extra = configModule.get(role + 'ExtraWhy') || {};
  const word = (n) => {
    const own = typeof extra[n] === 'string' && extra[n] ? oneLine(extra[n]) : '', fixed = role === 'dev' && FOR[short(n)];
    return own ? n + ' (' + own + ')' : fixed ? n + ' (for ' + fixed + ')' : n;
  };
  const called = fits.filter((n) => !have.get(n).manual).map(word);
  const read = fits.filter((n) => have.get(n).manual).map((n) => word(n) + ' at ' + have.get(n).file);
  return typed.map((x) => ' ' + x.use + ' is typed for you' + note(x.st) + '.' + why(x.st)).join('') +
    told.map((x) => ' ' + oneLine(x.st.when) + ' ' + label(x.use) + note(x.st) + '.' + why(x.st)).join('') +
    (called.length ? ' Use these skills where they fit: ' + called.join(', ') + '.' : '') +
    (read.length ? ' These skills cannot be called, so read the file of each and follow it where it fits: ' + read.join('; ') + '.' : '') +
    (LINE[role] ? ' Put a line in ' + LINE[role] + ' that starts "Skills run: " and lists the skills you ran, or says "Skills run: none".' + (started && role === 'dev' ? ' The command typed for you counts as run: list it.' : '') : '') +
    (role === 'dev' && list.includes('mattpocock-skills:code-review') ? SELF_REVIEW : '') +
    ' If one is not installed or cannot be called or read, carry on without it. Where a skill and CLAUDE.md or the constitution differ, the repo\'s rules win. ';
}

function named(role, opts?) {
  const { without } = opts || {};
  const repo = repoFor(role, (opts || {}).repo);
  const have = new Map([...installed().skills, ...repoSkills(repo)]);
  return wanted(role).filter((n) => n !== without).map((n) => ({ name: n, file: have.has(n) ? have.get(n).file || null : null, installed: have.has(n) }));
}

function missingText() {
  const { skills, plugins } = installed();
  const missing = [...new Set(ROLES.flatMap(wanted))].filter((n) => n.includes(':') && !skills.has(n)).sort();
  if (!missing.length) return '';
  const pins = pluginsModule.list(), removed = pluginsModule.removedIn(claudeDir()).filter((r) => !plugins.has(r.id.split('@')[0]));
  const gone = new Set(removed.map((r) => r.id.split('@')[0]));
  const how = [...new Set(missing.map((n) => n.includes(':') ? n.split(':')[0] : null).filter((p) => p && !plugins.has(p) && !gone.has(p)))].map((p) => {
    const k = pins.plugins.find((x) => x.name === p);
    if (!k) return '/plugin install ' + p;
    const add = k.marketplace !== 'claude-plugins-official' && pins.marketplaces[k.marketplace];
    return (add ? '/plugin marketplace add ' + add + ', then ' : '') + '/plugin install ' + p + '@' + k.marketplace;
  });
  const fix = (how.length ? ' To install, type in Claude Code: ' + how.join('; ') + '.' : removed.length ? '' : ' Their plugins are installed, so update them, or take the names off the list.') +
    (removed.length ? ' The room removed ' + removed.map((r) => r.id).join(', ') + ', since the marketplace serves another commit than plugins.json pins: a pull request that moves the pin brings it back.' : '');
  const head = 'Skills in Settings that are not installed, so briefs leave them out and sessions carry on without them.' + fix + ' Missing: ';
  let shown = missing.join(', ');
  for (let n = missing.length - 1; head.length + shown.length > 490 && n > 0; n--) shown = missing.slice(0, n).join(', ') + ' and ' + (missing.length - n) + ' more';
  return head + shown + '.';
}
const inContainer = () => (process.env.RELAY_IN_CONTAINER ? process.env.RELAY_IN_CONTAINER === '1' : fs.existsSync('/.dockerenv'));

function lacking() {
  if (process.env.RELAY_NEEDS_SKILLS === '0') return null;
  const pl = pluginsModule;
  const { skills: have, plugins } = installed(), dir = claudeDir();
  const roles = ROLES.map((role) => ({ role, names: wanted(role).filter((n) => n.includes(':') && !have.has(n)) })).filter((r) => r.names.length);
  const pins = pl.list().plugins;
  const need = [...new Set(roles.flatMap((r) => r.names.map((n) => (n.includes(':') ? n.split(':')[0] : null))).filter((p) => p && !plugins.has(p)))]
    .map((p) => { const k = pins.find((x) => x.name === p); return k ? pl.idOf(k) : p; });
  const differs = pl.differs(pl.installedIn(dir)), removed = pl.removedIn(dir).filter((r) => !plugins.has(r.id.split('@')[0]));
  if (!roles.length && !differs.length && !removed.length) return null;
  const off = new Set(removed.map((r) => r.id));
  return { roles, commands: pl.commands(need.filter((id) => !off.has(id)), pl.knownMarkets(dir), inContainer()), differs, removed };
}
const said = new Map();
function notice(channel) {
  const text = missingText();
  if (!text || said.get(channel) === text) return;
  said.set(channel, text);
  try { chatModule.announce(channel, text); } catch (e) { console.error('Could not say which skills are missing: ' + e.message); }
}

function roleOf(body, own, lead) {
  if (lead) return 'lead';
  if (body.task) return 'dev';
  if (body.role === 'reviewer' || (own && own.reviewOf)) return 'reviewer';
  return ['pm', 'manager', 'coo', 'security'].includes(body.role) ? body.role : null;
}
function modelArgs(role) {
  if (!role) return [];
  const m = configModule.get(role + 'Model');
  return m && MODEL.test(m) ? ['--model', m] : [];
}

const setName = (repo, set?) => setFor(repo, set).name;

export { named, REVIEW, TDD, FIX_KINDS, IMPLEMENT, TO_TICKETS, TRIAGE, RETRO_SKILL, slash, start, startOf, stepsOf, startWith, BUILT_IN, repoSkills, repoSets, setName, STEPS, coded, wanted, migrate, ROLES, MODEL, modelOk, skillsOk, names, installed, aboutOf, brief, missingText, lacking, notice, roleOf, modelArgs };
