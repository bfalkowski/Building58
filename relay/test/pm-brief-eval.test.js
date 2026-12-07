// The PM-brief eval is a report the person runs by hand (npm run pm-brief-eval). npm test does not hold
// the briefs (idea, check and sort) to the text the eval last judged. Here relay/pm-brief-eval.js runs against a fake
// edd-platform suite gate, and writes a new report only when no test that passed before fails now.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { forEval } = require('../pm-brief.js');
const { evaluate, BRIEFS } = require('../pm-brief-eval.js');

test('the PM brief asks the PM to mark tickets that change the same code as blocked', () => {
  const brief = forEval();
  assert.match(brief, /same behavior or the same part of the relay or room/);
  assert.ok(brief.includes('node relay/ticket.js blockers ID --blocked-by ID --why'), 'names the command');
  assert.match(brief, /Mark only a clear overlap/);
  assert.match(brief, /keep the blockers it has/);
  assert.ok(brief.includes('node relay/ticket.js show ID'), 'says how to read the blockers');
  assert.match(brief, /later one as blocked by the earlier/);
});

test('the PM brief asks for a kind on every ticket it files', () => {
  const brief = forEval();
  assert.match(brief, /--kind docs, tests, bug or feature \(or another that ticket\.js kinds lists\) on every ticket/);
  assert.ok(!brief.includes('when you know it'), 'does not make the kind optional');
});

test('the judged brief holds nothing from this computer', () => {
  const brief = forEval();
  assert.ok(!brief.includes(os.homedir()) && !brief.includes(__dirname), 'no path of this checkout');
  assert.ok(brief.includes('node relay/ticket.js create'), brief);
  assert.doesNotMatch(brief, /Use these skills/, 'no skills from this person\'s settings');
  assert.ok(brief.includes('Do not run ticket.js priority or order'), 'the PM as it starts: the order switch off');
});

function fakeEdd(passes) {
  const calls = [], contracts = [], versions = {}, scenarios = [], runs = {}, owner = {}, agents = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const b = body ? JSON.parse(body) : null, route = req.url.replace('/api/projects/project_default', '');
      calls.push(req.method + ' ' + route.replace(/[a-z]+_\d+/g, 'ID'));
      const send = (x) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
      const id = (p) => p + '_' + (++n);
      if (route === '/agent-designs') { agents.push(b.name); return send({ agent: { id: id('agent') } }); }
      if (route === '/eval-contracts') { contracts.push(b); return send({ id: id('contract') }); }
      if (route === '/scenarios') { const s = { id: id('scenario') }; scenarios.push(s.id); owner[s.id] = b.agent_design_id; return send(s); }
      if (/\/versions$/.test(route)) { const v = { id: id('version'), label: b.version_label, instructions: b.instructions }; versions[v.id] = v; return send(v); }
      const run = /\/versions\/([^/]+)\/suite-runs$/.exec(route);
      const suiteOf = (vid, at, agent) => {
        const set = passes[versions[vid].label];
        const pass = Array.isArray(set[0]) ? set[at % set.length] : set;
        const tests = scenarios.filter((s) => !agent || owner[s] === agent).map((s, i) => ({ scenario_id: s, eval_result: { passed: pass[i] === true || pass[i] >= 8, score: typeof pass[i] === 'number' ? pass[i] : pass[i] ? 8 : 5, ...(passes.rules && !(pass[i] === true || pass[i] >= 8) ? { [passes.key || 'check_results']: passes.rules } : {}) } }));
        return { passed: tests.filter((t) => t.eval_result.passed).length, total: tests.length, tests };
      };
      if (run) { runs[run[1]] = (runs[run[1]] || 0) + 1; return send(suiteOf(run[1], runs[run[1]] - 1, /agent-designs\/([^/]+)/.exec(route)[1])); }
      if (route === '/comparisons/suite') {
        const a = suiteOf(b.baseline_version_id, 0, owner[scenarios[scenarios.length - 1]]).tests, c = suiteOf(b.candidate_version_id, 0, owner[scenarios[scenarios.length - 1]]).tests;
        const tests = c.map((t, i) => ({ scenario_id: t.scenario_id, outcome: [['still_failing', 'fixed'], ['regressed', 'still_passing']][+a[i].eval_result.passed][+t.eval_result.passed] }));
        const totals = { total: tests.length };
        for (const k of ['fixed', 'regressed', 'still_passing', 'still_failing']) totals[k] = tests.filter((t) => t.outcome === k).length;
        return send({ id: 'comparison_1', tests, totals });
      }
      res.statusCode = 404;
      send({ detail: 'Not Found' });
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ calls, contracts, versions, agents, api: 'http://127.0.0.1:' + server.address().port + '/api', stop: () => server.close() })));
}

function setup(t, stamp) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-brief-eval-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const kit = path.join(dir, 'kit');
  fs.mkdirSync(kit);
  for (const f of ['harness_note', 'repo_notes', 'rubric_v2', 'rubric_check', 'rubric_sort', 'idea_a', 'idea_b', 'idea_c', 'board_empty', 'board_b', 'board_c']) fs.writeFileSync(path.join(kit, f + '.txt'), f + '\n');
  const file = path.join(dir, 'pm-brief-eval.json');
  const others = Object.fromEntries(BRIEFS.slice(1).map((b) => [b.key, { brief: b.brief(), judged: {} }]));
  if (stamp !== undefined) fs.writeFileSync(file, JSON.stringify({ ...others, ...stamp }));
  const lines = [];
  return { kit, file, lines, log: (l) => lines.push(l), read: () => fs.readFileSync(file, 'utf8') };
}

test('a brief the eval already judged runs nothing', async (t) => {
  const s = setup(t, { brief: forEval() });
  const edd = await fakeEdd({});
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 0);
  assert.deepStrictEqual(edd.calls, []);
  assert.match(s.lines.join('\n'), /Nothing to run/);
});

test('the built contracts hold the section checks and the judge, and no output_not_contains check', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [true, true, true], changed: [true, true, true] });
  t.after(edd.stop);
  await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log);
  assert.ok(edd.contracts.length >= 4);
  for (const c of edd.contracts) {
    assert.ok(!c.checks.some((k) => k.type === 'output_not_contains'), 'no check fails a ticket for a dash, arrow or checkbox');
    assert.ok(c.checks.some((k) => k.type === 'rubric_judge'), 'the judge stays');
  }
  assert.ok(edd.contracts[0].checks.some((k) => k.id === 'has_what_to_build'), 'the section checks stay');
});

test('a changed brief that fails a test the old one passed is worse: exit 1, the judged text stays', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const before = s.read();
  const edd = await fakeEdd({ judged: [true, false, true], changed: [true, true, false] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 1);
  assert.strictEqual(s.read(), before, 'npm test keeps failing');
  const labels = Object.values(edd.versions).map((v) => [v.label, v.instructions]);
  assert.deepStrictEqual(labels, [['judged', 'the old brief'], ['changed', forEval()]], 'both briefs run in the same suite');
  assert.ok(edd.calls.includes('POST /comparisons/suite'), 'edd-platform\'s suite comparison decides');
  assert.strictEqual(edd.calls.filter((c) => c === 'POST /scenarios').length, 3, 'the kit\'s three tests');
  assert.strictEqual(edd.calls.filter((c) => c === 'POST /eval-contracts').length, 4, 'a contract on each test, so the suite counts it');
  const out = s.lines.join('\n');
  assert.match(out, /C: failed, score 5 \(runs 5, 5, 5\), was 8 \(runs 8, 8, 8\), regressed/);
  assert.match(out, /B: passed, score 8 \(runs 8, 8, 8\), was 5 \(runs 5, 5, 5\), fixed/);
  assert.match(out, /The eval got worse: C passed in every run before and fails in 3 of 3 runs now/);
});

test('a changed brief that loses no test is kept, with what the eval found', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [true, false, false], changed: [true, true, false] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 0);
  const stamp = JSON.parse(s.read());
  assert.strictEqual(stamp.brief, forEval(), 'npm test passes again');
  assert.strictEqual(stamp.judged.passed, 2);
  assert.strictEqual(stamp.judged.before, 1);
  assert.deepStrictEqual(stamp.judged.totals, { total: 3, fixed: 1, regressed: 0, still_passing: 1, still_failing: 1 });
  assert.deepStrictEqual(stamp.judged.tests.map((x) => x.test + ' ' + x.outcome), ['A still_passing', 'B fixed', 'C still_failing']);
});

test('with no judged brief yet, the brief now runs alone and becomes the first', async (t) => {
  const s = setup(t, null);
  const edd = await fakeEdd({ changed: [false, true, true] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 0);
  assert.ok(!edd.calls.includes('POST /comparisons/suite'), 'nothing to compare with');
  const stamp = JSON.parse(s.read());
  assert.strictEqual(stamp.brief, forEval());
  assert.strictEqual(stamp.judged.passed, 2);
  assert.strictEqual(stamp.judged.comparison, undefined);
});

test('a missing kit file or an edd-platform that is down stops the eval and writes nothing', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const before = s.read();
  fs.rmSync(path.join(s.kit, 'board_b.txt'));
  await assert.rejects(evaluate({ kit: s.kit, api: 'http://127.0.0.1:1/api', project: 'project_default', stamp: s.file }, s.log), /has no board_b\.txt/);
  fs.writeFileSync(path.join(s.kit, 'board_b.txt'), 'b');
  const edd = await fakeEdd({});
  edd.stop();
  await assert.rejects(evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), /Could not reach .*Start edd-platform/);
  assert.strictEqual(s.read(), before);
});

test('a score drop in one scenario, with no pass turning to fail, is worse: exit 1, the judged text stays', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const before = s.read();
  const edd = await fakeEdd({ judged: [4, 5, 5], changed: [5, 5, 3] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 1);
  assert.strictEqual(s.read(), before);
  const out = s.lines.join('\n');
  assert.match(out, /C mean score dropped from 5 to 3, more than the spread 0/);
  assert.doesNotMatch(out, /total score/);
  assert.doesNotMatch(out, /A mean score/);
});

test('a rise in one scenario does not hide a drop in another', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [4, 5, 5], changed: [6, 5, 4] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 1);
  assert.match(s.lines.join('\n'), /C mean score dropped from 5 to 4, more than the spread 0/);
});

test('a score that rises with no pass changing is kept, and the total is written', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [4, 4, 5], changed: [5, 4, 6] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log), 0);
  assert.strictEqual(JSON.parse(s.read()).judged.score, 15);
});

test('the output names the failing rules in each scenario', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const rules = [{ id: 'R3', passed: false, reason: 'Acceptance criteria name no seam.' }, { id: 'R1', passed: true, reason: 'fine' }];
  const edd = await fakeEdd({ judged: [4, 4, 4], changed: [5, 5, 5], rules });
  t.after(edd.stop);
  await evaluate({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file }, s.log);
  const out = s.lines.join('\n');
  for (const k of ['A', 'B', 'C']) assert.match(out, new RegExp(k + ': failed, score 5 \\(runs 5, 5, 5\\), was 4[^\\n]*\\n {2}failed R3: Acceptance criteria name no seam\\.'));
  assert.doesNotMatch(out, /failed R1/);
});

test('failing rules are read from the checks key too, and an answer with neither key prints none', async (t) => {
  const rules = [{ id: 'R2', passed: false, reason: 'No blocked by line.' }];
  const a = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [4, 4, 4], changed: [5, 5, 5], rules, key: 'checks' });
  t.after(edd.stop);
  await evaluate({ kit: a.kit, api: edd.api, project: 'project_default', stamp: a.file }, a.log);
  assert.match(a.lines.join('\n'), /A: failed, score 5 \(runs 5, 5, 5\), was 4[^\n]*\n {2}failed R2: No blocked by line\./);
  const b = setup(t, { brief: 'the old brief' });
  const bare = await fakeEdd({ judged: [4, 4, 4], changed: [5, 5, 5] });
  t.after(bare.stop);
  await evaluate({ kit: b.kit, api: bare.api, project: 'project_default', stamp: b.file }, b.log);
  assert.doesNotMatch(b.lines.join('\n'), /\n {2}failed /);
  assert.deepStrictEqual(JSON.parse(b.read()).judged.tests.map((x) => x.failing), [[], [], []]);
});

const opts = (s, edd) => ({ kit: s.kit, api: edd.api, project: 'project_default', stamp: s.file });

test('each brief runs its suite 3 times', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({ judged: [4, 4, 4], changed: [4, 4, 4] });
  t.after(edd.stop);
  await evaluate(opts(s, edd), s.log);
  assert.strictEqual(edd.calls.filter((c) => /suite-runs$/.test(c)).length, 6);
});

test('a one point wobble the old brief shows itself is not worse', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({
    judged: [[4, 4, 5], [5, 4, 4], [4, 5, 4]],
    changed: [[4, 4, 4], [4, 4, 4], [4, 4, 4]],
  });
  t.after(edd.stop);
  assert.strictEqual(await evaluate(opts(s, edd), s.log), 0);
  assert.strictEqual(JSON.parse(s.read()).brief, forEval());
});

test('a drop past the old brief\'s spread is worse, and the means are shown', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const edd = await fakeEdd({
    judged: [[5, 5, 5], [5, 5, 5], [5, 5, 5]],
    changed: [[5, 5, 3], [5, 5, 3], [5, 5, 4]],
  });
  t.after(edd.stop);
  assert.strictEqual(await evaluate(opts(s, edd), s.log), 1);
  const out = s.lines.join('\n');
  assert.match(out, /C mean score dropped from 5 to 3\.3, more than the spread 0 of the old brief/);
  assert.doesNotMatch(out, /A mean score/);
});

test('a test that passed in every old run and fails in most new runs is worse', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const e2 = await fakeEdd({ judged: [[true, true, true]], changed: [[true, true, false], [true, true, false], [true, true, true]] });
  t.after(e2.stop);
  assert.strictEqual(await evaluate(opts(s, e2), s.log), 1);
  assert.match(s.lines.join('\n'), /C passed in every run before and fails in 2 of 3 runs now/);
});

test('each failed check is named once with how many runs it failed in', async (t) => {
  const s = setup(t, { brief: 'the old brief' });
  const rules = [{ check_id: 'has_advise', passed: false, reason: 'Found one.' }];
  const edd = await fakeEdd({ judged: [4, 4, 4], changed: [4, 4, 4], rules });
  t.after(edd.stop);
  await evaluate(opts(s, edd), s.log);
  assert.match(s.lines.join('\n'), /A: failed[^\n]*\n {2}failed has_advise: Found one\. \(3 of 3 runs\)/);
});

test('a changed check brief or sort brief is judged by its own agent and tests, and the idea brief is left alone', async (t) => {
  for (const key of ['check', 'sort']) {
    const s = setup(t, { brief: forEval(), judged: { passed: 3 }, [key]: { brief: 'the old ' + key + ' brief', judged: {} } });
    const edd = await fakeEdd({ judged: [4, 4, 4], changed: [4, 5, 4] });
    t.after(edd.stop);
    assert.strictEqual(await evaluate(opts(s, edd), s.log), 0);
    assert.deepStrictEqual(edd.agents, ['PM brief eval ' + key]);
    const labels = Object.values(edd.versions).map((v) => [v.label, v.instructions]);
    assert.deepStrictEqual(labels, [['judged', 'the old ' + key + ' brief'], ['changed', BRIEFS.find((b) => b.key === key).brief()]]);
    assert.match(s.lines.join('\n'), new RegExp(key + ' B: failed, score 5 .*was 4'));
    const out = JSON.parse(s.read());
    assert.strictEqual(out[key].brief, BRIEFS.find((b) => b.key === key).brief());
    assert.strictEqual(out.brief, forEval());
    assert.strictEqual(out.judged.passed, 3, 'the idea brief\'s judgment is kept');
  }
});

test('a check brief that gets worse stops the eval and the file stays', async (t) => {
  const s = setup(t, { brief: forEval(), judged: {}, check: { brief: 'old check', judged: {} } });
  const before = s.read();
  const edd = await fakeEdd({ judged: [5, 5, 5], changed: [5, 5, 3] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate(opts(s, edd), s.log), 1);
  assert.strictEqual(s.read(), before);
  assert.match(s.lines.join('\n'), /The eval got worse: check C mean score dropped from 5 to 3/);
});

test('with no judgment of the check and sort briefs yet, each runs alone and is written', async (t) => {
  const s = setup(t, { brief: forEval(), judged: {}, check: undefined, sort: undefined });
  const edd = await fakeEdd({ changed: [true, true, true] });
  t.after(edd.stop);
  assert.strictEqual(await evaluate(opts(s, edd), s.log), 0);
  assert.deepStrictEqual(edd.agents, ['PM brief eval check', 'PM brief eval sort']);
  const out = JSON.parse(s.read());
  assert.strictEqual(out.check.judged.passed, 3);
  assert.strictEqual(out.sort.brief, BRIEFS[2].brief());
});

test('the check and sort briefs held in the eval hold nothing from this computer', () => {
  for (const b of BRIEFS.slice(1)) {
    const text = b.brief();
    assert.ok(!text.includes(os.homedir()) && !text.includes(__dirname), b.key);
    assert.ok(text.includes('node relay/ticket.js advise'), b.key);
  }
});
