// Which skill steps a Dev session ran, read from the calls in Claude Code's transcript of it (relay/seat-steps.ts
// hands them over in order). A skill ran when the session called it with the Skill tool (a bare name such as code-review
// counts as its full name on the list), started it with an Agent call that is for it (its subagent_type is the skill's short
// name, or its text names exactly one listed skill and not after 'not' or 'never'; a call that names several, such as a whole
// brief passed on, counts none), read its whole SKILL.md (a skill only a person can run cannot be called), or the relay
// typed its slash command as the session's first message. A part of a SKILL.md, such as the Read tool with a
// limit or a cat piped into head, does not count for a Dev's steps. SKILL_FILE finds a SKILL.md in a nested skills folder too.
// The Metrics counts differ: there any read of a SKILL.md under a skills folder (skillOfPath) or a name on a 'Skills run:'
// line (runLine, an item of words with no spaces; 'none' and prose count nothing) counts a skill once. A skill was asked for when the brief names it.
// A gh pr create counts as the PR only as the command run, at the start of a part split on && || ; | or a newline, not with --help or in an echo or grep.
// The skills a session was asked for come from the Dev skills list at read time, so a changed setting re-measures a session on its next size change.
// A Dev change owes /verify when the session edited a file under office/ or relay/ of its checkout (not relay/test or office/baked).
// The record holds skill names and flags only, no words from the session. The share of PRs opened with no
// self-review is on the Metrics page, in three groups from one rule (groupOf in relay/self-review.ts): review is a code-review before
// the first gh pr create, late is one after it (the relay types the skill once the PR is open), and a session with neither never ran it.

import path from 'path';

const SELF_REVIEW = 'mattpocock-skills:code-review';
const COMMAND = /<command-name>\/?([\w.:-]+)<\/command-name>|^\s*\/([\w.-]+:[\w.-]+)(?=\s|$)/;
const SKILL_FILE = /([^\s'"]*skills\/(?:[\w.-]+\/)*?([\w.-]+)\/SKILL\.md)/;
const SKILL_PATH = /(?:^|\/)skills\/(?:[\w.-]+\/)*?([\w.-]+)\/SKILL\.md$/;
const RUN_LINE = /^[ \t>*_`-]*Skills run:[ \t*_`]*(.*)$/gim;
const PR_COMMAND = /^\s*(?:\w+=\S*\s+)*gh\s+pr\s+create(?:\s(?!.*(?:--help|-h)(?:\s|$))|$)/;
const PARTIAL = /\|\s*\w|\b(head|tail|sed|grep|awk|wc)\b/;

function classify(name, input, root) {
  const i = input && typeof input === 'object' ? input : {};
  if (name === 'Skill') return typeof i.skill === 'string' ? [{ k: 'skill', name: i.skill.slice(0, 100) }] : [];
  if (name === 'Agent' || name === 'Task') return [{ k: 'agent', type: typeof i.subagent_type === 'string' ? i.subagent_type.slice(0, 100) : '', text: [i.subagent_type, i.description, i.prompt].filter((x) => typeof x === 'string').join(' ').slice(0, 4000) }];
  if (name === 'Read') {
    const m = typeof i.file_path === 'string' && SKILL_FILE.exec(i.file_path);
    return m ? [{ k: 'read', skill: m[2], whole: !(Number(i.limit) > 0) && !(Number(i.offset) > 1) }] : [];
  }
  if ((name === 'Edit' || name === 'Write' || name === 'NotebookEdit') && typeof (i.file_path || i.notebook_path) === 'string') return [{ k: 'edit', owes: owesVerify(i.file_path || i.notebook_path, root) }];
  if (name === 'Bash' && typeof i.command === 'string') {
    const out: any[] = [], m = SKILL_FILE.exec(i.command);
    if (m) out.push({ k: 'read', skill: m[2], whole: /\bcat\b/.test(i.command) && !PARTIAL.test(i.command.replace(/\bcat\b/, '')) });
    if (i.command.split(/&&|\|\||[;|\n]/).some((part) => PR_COMMAND.test(part))) out.push({ k: 'pr' });
    return out;
  }
  return [];
}

const OWES_VERIFY = /^(office|relay)\/(?!test\/|baked\/).+/;
const put = (obj, key, value) => Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
const bump = (obj, key, by) => put(obj, key, (Object.hasOwn(obj, key) ? obj[key] : 0) + by);

function owesVerify(file, root?) {
  let rel = String(file);
  if (path.isAbsolute(rel)) {
    if (!root) return false;
    rel = path.relative(root, rel);
  }
  return OWES_VERIFY.test(rel.split(path.sep).join('/'));
}
const VERIFY = 'verify';

const short = (n) => String(n).split(':').pop();
const NOT = /\b(?:do not|don't|never|not|without)\s+(?:\w+\s+){0,2}$/i;
const meant = (text, n) => {
  const re = new RegExp('(^|[^\\w:-])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])', 'g');
  for (const m of text.matchAll(re)) if (!NOT.test(text.slice(Math.max(0, m.index - 30), m.index + m[1].length))) return true;
  return false;
};
const named = (text, n) => new RegExp('(^|[^\\w:-])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])').test(text);

function measure(events, first, wanted) {
  const text = String(first || ''), want = wanted || [];
  const typed = COMMAND.exec(text), typedName = typed ? typed[1] || typed[2] : null;
  const asked = want.filter((n) => named(text, n) || n === typedName);
  const at = new Map();
  const mark = (n, i) => { if (!at.has(n)) at.set(n, i); };
  if (typedName && want.includes(typedName)) mark(typedName, -1);
  const list = events || [];
  list.forEach((e, i) => {
    if (!e) return;
    for (const n of want) {
      if (e.k === 'skill' && (e.name === n || e.name === short(n))) mark(n, i);
      else if (e.k === 'read' && e.whole && e.skill === short(n)) mark(n, i);
    }
    if (e.k === 'agent') {
      const hit = want.filter((n) => meant(e.text, n) || (e.type && e.type === short(n)));
      if (hit.length === 1) mark(hit[0], i);
    }
  });
  const owes = list.some((e) => e && e.k === 'edit' && e.owes);
  const verify = list.some((e) => e && ((e.k === 'skill' && e.name === VERIFY) || (e.k === 'read' && e.whole && e.skill === VERIFY)));
  const pr = list.findIndex((e) => e && e.k === 'pr');
  const review = at.has(SELF_REVIEW) && (pr < 0 || at.get(SELF_REVIEW) < pr);
  const late = at.has(SELF_REVIEW) && pr >= 0 && at.get(SELF_REVIEW) > pr;
  return { asked, ran: want.filter((n) => at.has(n)), pr: pr >= 0, review, late, owes, verify: owes && verify };
}

const skillOfPath = (file) => { const m = typeof file === 'string' && SKILL_PATH.exec(file); return m ? m[1] : null; };
function runLine(text) {
  const out = [];
  for (const m of String(text || '').matchAll(RUN_LINE)) {
    for (const item of m[1].replace(/\([^)]*\)/g, '').split(/,|\band\b/)) {
      const n = item.trim().replace(/^[`*_]+|[`*_.]+$/g, '');
      if (/^[\w.:-]{1,100}$/.test(n) && n.toLowerCase() !== 'none') out.push(n);
    }
  }
  return out;
}

function typedOf(text) {
  const m = COMMAND.exec(String(text || ''));
  return m ? m[1] || m[2] : null;
}

export { typedOf, classify, skillOfPath, runLine, short, measure, SELF_REVIEW, owesVerify, put, bump };
