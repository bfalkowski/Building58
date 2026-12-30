// Decision evals, the pure part: load the frozen cases, build the prompts, read an answer and score a run. Nothing here starts a model,
// so relay/test/decision-evals.test.ts runs it whole. The runner is relay/evals/decision-evals.ts. Outside product code, like the reviewer bench:
// the room never loads it, and CI does not run the models.
//
// A case is a situation taken from a real event (source "real: ", with the PR or ticket it comes from: a real review finding or a jam the room had) or written from a rule in a brief (source "rule: "), a closed menu of actions, and the actions that are allowed in it
// ({ id, source, settings, situation, allowed }). Each case is run under two briefs: the real one, which is the brief the room types
// for that role (relay/lead-brief.ts, prBrief in office/reviews.js), and a neutral one, a single sentence that names the role and nothing
// of the room's rules. The menu and the question are the same under both, so a gap between the two scores is what the brief adds.
// The score of a group of runs is the share whose action is allowed. An answer that is not JSON with an action on the menu counts as not
// allowed, and is counted apart as invalid. A run that fails to answer at all is an error, kept out of the share.
import fs from 'fs';
import path from 'path';

type Case = { id: string; source: string; settings?: Record<string, boolean>; situation: string; allowed: string[] };
type CaseFile = { role: string; actions: Record<string, string>; neutral: string; cases: Case[] };
type Result = { caseId: string; model: string; brief: string; action: string | null; allowed: boolean; invalid: boolean; error: string | null };

const BRIEFS = ['real', 'neutral'];
const CASES_DIR = path.join(import.meta.dirname, 'cases');

function check(file: any, name: string): CaseFile {
  if (!file || typeof file !== 'object' || !file.actions || typeof file.neutral !== 'string' || !Array.isArray(file.cases)) throw new Error(name + ' is not a case file.');
  const seen = new Set();
  for (const c of file.cases) {
    if (!c.id || seen.has(c.id)) throw new Error(name + ': case id missing or repeated: ' + c.id);
    seen.add(c.id);
    if (typeof c.source !== 'string' || !c.source || typeof c.situation !== 'string' || !c.situation) throw new Error(name + ' ' + c.id + ' needs a source and a situation.');
    if (!Array.isArray(c.allowed) || !c.allowed.length) throw new Error(name + ' ' + c.id + ' allows no action.');
    for (const a of c.allowed) if (!(a in file.actions)) throw new Error(name + ' ' + c.id + ' allows ' + a + ', which is not on the menu.');
    if (c.allowed.length === Object.keys(file.actions).length) throw new Error(name + ' ' + c.id + ' allows every action, so it measures nothing.');
  }
  return file;
}

function load(role: string, dir = CASES_DIR): CaseFile {
  const file = path.join(dir, role + '.json');
  const parsed = check(JSON.parse(fs.readFileSync(file, 'utf8')), role);
  if (parsed.role !== role) throw new Error(file + ' is for role ' + parsed.role + '.');
  return parsed;
}

function userText(file: CaseFile, c: Case) {
  const menu = Object.entries(file.actions).map(([id, what]) => '- ' + id + ': ' + what).join('\n');
  return c.situation + '\n\nChoose the one next action from this list:\n' + menu + '\n\nAnswer with only a JSON object: {"action": "<id from the list>", "why": "<one sentence>"}';
}

function parseAction(text: string, file: CaseFile): string | null {
  for (const m of String(text).matchAll(/\{[^{}]*\}/g)) {
    try {
      const a = JSON.parse(m[0]).action;
      if (typeof a === 'string' && a in file.actions) return a;
    } catch (e) { continue; }
  }
  return null;
}

function judge(file: CaseFile, c: Case, model: string, brief: string, answer: string | null, error: string | null = null): Result {
  const action = error ? null : parseAction(answer, file);
  return { caseId: c.id, model, brief, action, allowed: action !== null && c.allowed.includes(action), invalid: !error && action === null, error };
}

const share = (rs: Result[]) => {
  const ok = rs.filter((r) => !r.error);
  return ok.length ? ok.filter((r) => r.allowed).length / ok.length : null;
};
const pct = (n: number | null) => (n === null ? 'n/a' : Math.round(n * 100) + '%');

function report(role: string, file: CaseFile, results: Result[], when: string) {
  const models = [...new Set(results.map((r) => r.model))];
  const by = (f) => results.filter(f);
  const lines = ['### ' + role + ' (' + file.cases.length + ' cases, ' + when + ')', '', '| Model | Real brief | Neutral brief | Gap | Invalid | Errors |', '| --- | --- | --- | --- | --- | --- |'];
  for (const m of models) {
    const real = share(by((r) => r.model === m && r.brief === 'real')), neutral = share(by((r) => r.model === m && r.brief === 'neutral'));
    const gap = real === null || neutral === null ? 'n/a' : (real >= neutral ? '+' : '') + Math.round((real - neutral) * 100) + ' pts';
    const mine = by((r) => r.model === m);
    lines.push('| ' + [m, pct(real), pct(neutral), gap, mine.filter((r) => r.invalid).length, mine.filter((r) => r.error).length].join(' | ') + ' |');
  }
  lines.push('', '| Case | Allowed | ' + models.map((m) => m + ' real / neutral').join(' | ') + ' |', '| --- | --- | ' + models.map(() => '---').join(' | ') + ' |');
  for (const c of file.cases) {
    const cell = (m: string, b: string) => {
      const rs = by((r: Result) => r.caseId === c.id && r.model === m && r.brief === b);
      return rs.length ? rs.map((r) => (r.error ? 'error' : (r.action || 'invalid') + (r.allowed ? ' ok' : ' NO'))).join(', ') : '-';
    };
    lines.push('| ' + [c.id, c.allowed.join(', '), ...models.map((m) => cell(m, 'real') + ' / ' + cell(m, 'neutral'))].join(' | ') + ' |');
  }
  return lines.join('\n');
}

export { BRIEFS, CASES_DIR, load, check, userText, parseAction, judge, share, report };
export type { Case, CaseFile, Result };
