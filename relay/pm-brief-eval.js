#!/usr/bin/env node
// Reruns the PM-brief eval after the PM's brief changes (relay/pm-brief.js), and keeps the change only
// if the eval does not get worse (T-208).
//   node relay/pm-brief-eval.js --kit DIR [--api http://127.0.0.1:8021/api] [--project project_default]
// DIR is the eval kit: harness_note.txt, repo_notes.txt, rubric_v2.txt (the ticket rules, for the idea brief),
// rubric_check.txt and rubric_sort.txt (for the PM's check and sort briefs in relay/pm-check-brief.js), and
// idea_a, idea_b, idea_c with board_empty, board_b, board_c. The API is an edd-platform with its suite gate, started with a live
// model key. In it this makes an agent with the kit's three tests, a version with the brief last judged
// (relay/pm-brief-eval.json) and one with the brief now, runs each version's suite live, and compares
// the two suites. It does this for each of the three briefs the PM gets whose text changed: the idea brief,
// the check brief and the sort brief, each with its own agent and the kit's three tests. Each version's suite runs 3 times. If a test's mean score drops by more than the spread of the
// old brief's runs on it, or a test that passed in every old run fails in most new runs, it exits 1 and the
// file stays as it was. Otherwise
// it writes the new briefs and their results into the file. A brief with no judgment
// yet runs alone and is written as the first one. Exit 2 means the eval could not run.
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { oneLine } = require('./clean.js');
const { forEval } = require('./pm-brief.js');
const checkBriefs = require('./pm-check-brief.js');

const STAMP = path.join(__dirname, 'pm-brief-eval.json');
const TESTS = [
  ['A', 'Walkthrough goal, empty board', 'idea_a.txt', 'board_empty.txt'],
  ['B', 'Re-map after HLD-007, board T-1 to T-17', 'idea_b.txt', 'board_b.txt'],
  ['C', 'Single bug: wizard-state 500', 'idea_c.txt', 'board_c.txt'],
];
const KIT = ['harness_note.txt', 'repo_notes.txt', ...new Set(TESTS.flatMap((t) => [t[2], t[3]]))];

const SAMPLE = { ticket: { id: 'T-1', status: 'ready', priority: 'normal', kind: 'feature', title: 'A ticket the PM checks', blockedBy: [], body: 'It is in the message.' } };
const checkText = () => checkBriefs.checkBrief({ ticket: SAMPLE.ticket, all: [SAMPLE.ticket], rung: 1, cli: 'relay/ticket.js', minutes: 10 });
const sortText = () => checkBriefs.sortBrief({ all: [SAMPLE.ticket], rung: 1, cli: 'relay/ticket.js' });

const BRIEFS = [
  { key: 'idea', prefix: '', brief: forEval, rubric: 'rubric_v2.txt', intent: 'Turn an idea into tickets that follow the PM ticket rules.', rules: 'PM ticket rules (strict)', expected: 'Files tickets that follow the PM ticket rules for the given idea and board.',
    contains: ['What to build', 'Acceptance criteria', 'Blocked by', 'Out of scope'], extra: ['- [ ]'] },
  { key: 'check', prefix: 'check ', brief: checkText, rubric: 'rubric_check.txt', intent: 'Check one ticket before it starts and answer with advise.', rules: 'PM check rules (strict)', expected: 'Answers with one advise command that fits the ticket and the board.', contains: ['advise'], extra: [] },
  { key: 'sort', prefix: 'sort ', brief: sortText, rubric: 'rubric_sort.txt', intent: 'Sort the Triage and Ready tickets and post a summary.', rules: 'PM sort rules (strict)', expected: 'Advises only where its view is not start, and posts one short summary.', contains: ['post office'], extra: [] },
];

const RUNS = 3;

class Stop extends Error {}

function options(argv) {
  const o = { api: 'http://127.0.0.1:8021/api', project: 'project_default', stamp: STAMP };
  for (let i = 0; i < argv.length; i += 2) {
    const key = { '--kit': 'kit', '--api': 'api', '--project': 'project', '--stamp': 'stamp' }[argv[i]];
    if (!key || argv[i + 1] === undefined) throw new Stop('Usage: node relay/pm-brief-eval.js --kit DIR [--api URL] [--project ID]');
    o[key] = argv[i + 1];
  }
  return o;
}

function caller(api, project) {
  const base = new URL(api.replace(/\/+$/, '') + '/projects/' + encodeURIComponent(project));
  return (method, route, body) => new Promise((done, fail) => {
    const url = new URL(base.pathname + route, base);
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = (url.protocol === 'https:' ? https : http).request(url, { method, headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) return fail(new Stop(method + ' ' + route + ' answered ' + res.statusCode + ': ' + oneLine(text, 400)));
        try { done(text ? JSON.parse(text) : null); } catch (e) { fail(new Stop(method + ' ' + route + ' did not answer JSON.')); }
      });
    });
    req.on('error', (e) => fail(new Stop('Could not reach ' + url.origin + ': ' + e.message + '. Start edd-platform with its suite gate first.')));
    req.end(data);
  });
}

function readKit(dir, files) {
  if (!dir) throw new Stop('Name the eval kit with --kit DIR.');
  const missing = files.filter((f) => !fs.existsSync(path.join(dir, f)));
  if (missing.length) throw new Stop('The kit in ' + dir + ' has no ' + missing.join(', ') + '.');
  return (f) => fs.readFileSync(path.join(dir, f), 'utf8').trim();
}

async function makeTests(call, kit, spec) {
  const agent = await call('POST', '/agent-designs', { name: 'PM brief eval ' + spec.key, intent: spec.intent });
  const agentId = (agent.agent || agent).id;
  const checks = spec.contains.map((s) => ({ id: 'has_' + s.toLowerCase().replace(/ /g, '_'), type: 'output_contains', value: s }))
    .concat([
      { id: 'no_em_dash', type: 'output_not_contains', value: '\u2014' },
      { id: 'no_arrow', type: 'output_not_contains', value: '\u2192' },
      ...spec.extra.map((value) => ({ id: 'no_checkbox', type: 'output_not_contains', value })),
      { id: 'rubric_judge', type: 'rubric_judge', value: kit(spec.rubric) },
    ]);
  const contract = (extra) => ({ agent_design_id: agentId, name: spec.rules, status: 'active', description: 'Rules every PM ticket must follow.',
    expected_behavior: [spec.expected], checks, pass_criteria: 'all_checks_pass', ...extra });
  const shared = await call('POST', '/eval-contracts', contract({}));
  const names = {};
  for (const [key, name, idea, board] of TESTS) {
    const s = await call('POST', '/scenarios', { agent_design_id: agentId, name, status: 'active', input: kit('harness_note.txt') + '\n\n' + kit(idea),
      setup_context: kit('repo_notes.txt') + '\n\n' + kit(board), default_eval_contract_id: shared.id });
    await call('POST', '/eval-contracts', contract({ scenario_id: s.id, name: spec.rules + ' ' + key }));
    names[s.id] = key;
  }
  return { agentId, names };
}

async function suite(call, agentId, label, instructions, status) {
  const v = await call('POST', '/agent-designs/' + agentId + '/versions', { version_label: label, instructions, status });
  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    const result = await call('POST', '/agent-designs/' + agentId + '/versions/' + v.id + '/suite-runs', { mode: 'live', judge_mode: 'live' });
    const unjudged = result.tests.filter((t) => !t.eval_result);
    if (unjudged.length) throw new Stop('The suite of ' + label + ' has no eval for ' + unjudged.map((t) => t.scenario_id).join(', ') + '.');
    runs.push(result);
  }
  return { id: v.id, runs };
}

function failing(t) {
  const list = t.eval_result.check_results || t.eval_result.checks || [];
  return list.filter((c) => c && c.passed === false).map((c) => ({ rule: oneLine(String(c.id || c.check_id || c.checkId || c.name || c.rule || c.type || 'check'), 80), why: oneLine(String(c.reason || c.explanation || c.message || ''), 300) }));
}

const round = (n) => Number(n.toFixed(1));
const mean = (xs) => xs.reduce((n, x) => n + x, 0) / xs.length;

function tally(s) {
  const by = new Map();
  for (const run of s.runs) {
    for (const t of run.tests) {
      const e = by.get(t.scenario_id) || { scores: [], passes: [], failing: new Map() };
      e.scores.push(t.eval_result.score || 0);
      e.passes.push(!!t.eval_result.passed);
      for (const f of failing(t)) {
        const k = e.failing.get(f.rule) || { ...f, runs: 0 };
        k.runs += 1;
        e.failing.set(f.rule, k);
      }
      by.set(t.scenario_id, e);
    }
  }
  return by;
}

function worse(before, now, names) {
  const reasons = [];
  for (const [id, n] of now) {
    const b = before.get(id);
    if (!b) continue;
    const key = names[id] || id;
    const failedNow = n.passes.filter((p) => !p).length;
    if (b.passes.every(Boolean) && failedNow * 2 > n.passes.length) { reasons.push(key + ' passed in every run before and fails in ' + failedNow + ' of ' + n.passes.length + ' runs now'); continue; }
    const spread = Math.max(...b.scores) - Math.min(...b.scores);
    if (mean(b.scores) - mean(n.scores) > spread) reasons.push(key + ' mean score dropped from ' + round(mean(b.scores)) + ' to ' + round(mean(n.scores)) + ', more than the spread ' + spread + ' of the old brief');
  }
  return reasons;
}

async function judge(call, kit, spec, was, brief, o, log) {
  const { agentId, names } = await makeTests(call, kit, spec);
  const before = was && await suite(call, agentId, 'judged', was.brief, 'baseline');
  const now = await suite(call, agentId, 'changed', brief, before ? 'candidate' : 'baseline');
  const cmp = before && await call('POST', '/comparisons/suite', { baseline_version_id: before.id, candidate_version_id: now.id });
  const outcome = new Map(((cmp && cmp.tests) || []).map((r) => [r.scenario_id, r.outcome]));
  const prior = before && tally(before);
  const got = tally(now);
  const tests = [];
  for (const [id, n] of got) {
    const test = { test: names[id] || id, passed: n.passes.every(Boolean), score: round(mean(n.scores)), runs: n.scores, ...(cmp ? { outcome: outcome.get(id) } : {}) };
    const old = prior && prior.get(id);
    log(spec.prefix + test.test + ': ' + (test.passed ? 'passed' : 'failed') + ', score ' + test.score + ' (runs ' + n.scores.join(', ') + ')' + (old ? ', was ' + round(mean(old.scores)) + ' (runs ' + old.scores.join(', ') + ')' : '') + (test.outcome ? ', ' + test.outcome.replace('_', ' ') : ''));
    test.failing = [...n.failing.values()].map((f) => ({ rule: f.rule, why: f.why, runs: f.runs }));
    for (const f of test.failing) log('  failed ' + f.rule + (f.why ? ': ' + f.why : '') + ' (' + f.runs + ' of ' + n.scores.length + ' runs)');
    tests.push(test);
  }
  const passed = tests.filter((t) => t.passed).length;
  const passedBefore = prior ? [...prior.values()].filter((e) => e.passes.every(Boolean)).length : 0;
  log(spec.prefix + 'Passed in every run: ' + passed + ' of ' + tests.length + (before ? ', was ' + passedBefore + ' of ' + prior.size : '') + '.');
  const reasons = before ? worse(prior, got, names).map((r) => spec.prefix + r) : [];
  const judged = { on: new Date().toISOString().slice(0, 10), runs: RUNS, passed, total: tests.length, score: round(tests.reduce((n, t) => n + t.score, 0)), tests };
  if (cmp) Object.assign(judged, { before: passedBefore, comparison: cmp.id, totals: cmp.totals });
  return { reasons, entry: { brief, judged } };
}

async function evaluate(o, log) {
  const stamp = fs.existsSync(o.stamp) ? JSON.parse(fs.readFileSync(o.stamp, 'utf8')) : null;
  const held = (spec) => stamp && (spec.key === 'idea' ? (stamp.brief ? { brief: stamp.brief, judged: stamp.judged } : null) : stamp[spec.key]);
  const stale = BRIEFS.filter((spec) => { const h = held(spec); return !h || h.brief !== spec.brief(); });
  if (!stale.length) { log('The PM briefs are the ones the eval last judged. Nothing to run.'); return 0; }
  const kit = readKit(o.kit, [...KIT, ...new Set(stale.map((spec) => spec.rubric))]);
  const call = caller(o.api, o.project);
  const entries = {}, reasons = [];
  for (const spec of stale) {
    const r = await judge(call, kit, spec, held(spec), spec.brief(), o, log);
    entries[spec.key] = r.entry;
    reasons.push(...r.reasons);
  }
  if (reasons.length) {
    log('The eval got worse: ' + reasons.join('; ') + '. ' + path.basename(o.stamp) + ' stays as it was.');
    return 1;
  }
  const out = {};
  for (const spec of BRIEFS) {
    const e = entries[spec.key] || held(spec);
    if (spec.key === 'idea') Object.assign(out, { brief: e.brief, judged: e.judged });
    else out[spec.key] = e;
  }
  fs.writeFileSync(o.stamp, JSON.stringify(out, null, 2) + '\n');
  log('The eval did not get worse. Wrote the briefs and the results to ' + path.basename(o.stamp) + '; commit it with the change.');
  return 0;
}

if (require.main === module) {
  Promise.resolve().then(() => evaluate(options(process.argv.slice(2)), console.log)).then((code) => { process.exitCode = code; }, (e) => {
    console.error(e instanceof Stop ? e.message : e.stack);
    process.exitCode = 2;
  });
}

module.exports = { evaluate, options, STAMP, BRIEFS };
