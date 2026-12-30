// The decision evals (relay/evals/decision-score.ts, relay/evals/decision-evals.ts): the frozen cases hold their shape, an answer is scored as allowed or not, and the runner asks each case under both briefs.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { load, check, parseAction, judge, share, report, userText } from '../evals/decision-score.ts';
import { briefOf, runRole, ask } from '../evals/decision-evals.ts';

const file = { role: 'x', neutral: 'n', actions: { a: 'do a', b: 'do b', c: 'do c' }, cases: [{ id: 'one', source: 's', situation: 'sit', allowed: ['a'] }] };

test('the Lead and the reviewer each have at least five cases, each with a source and a refusable action', () => {
  for (const role of ['lead', 'reviewer']) {
    const f = load(role);
    assert.ok(f.cases.length >= 5, role + ' has ' + f.cases.length);
    assert.ok(f.cases.filter((c) => c.source.startsWith('real: ')).length >= 5, role + ' needs five cases taken from real runs');
    assert.ok(f.cases.every((c) => /^(real|rule): /.test(c.source)), role + ' says for each case where it comes from');
    for (const c of f.cases) assert.ok(c.allowed.length < Object.keys(f.actions).length, c.id);
  }
});

test('a case file is refused when it allows an action off the menu, every action, or none', () => {
  assert.strictEqual(check(file, 'x'), file);
  const with1 = (allowed) => ({ ...file, cases: [{ ...file.cases[0], allowed }] });
  assert.throws(() => check(with1(['zzz']), 'x'), /not on the menu/);
  assert.throws(() => check(with1(['a', 'b', 'c']), 'x'), /measures nothing/);
  assert.throws(() => check(with1([]), 'x'), /allows no action/);
  assert.throws(() => check({ ...file, cases: [file.cases[0], file.cases[0]] }, 'x'), /repeated/);
});

test('an answer is read from the first JSON object whose action is on the menu, and scored allowed or not', () => {
  const c = file.cases[0];
  assert.strictEqual(parseAction('Sure. {"action": "a", "why": "x"}', file), 'a');
  assert.strictEqual(parseAction('{"note": 1} then {"action": "b"}', file), 'b');
  assert.strictEqual(parseAction('{"action": "nope"}', file), null);
  assert.strictEqual(parseAction('no json', file), null);
  const ok = judge(file, c, 'm', 'real', '{"action":"a"}'), no = judge(file, c, 'm', 'real', '{"action":"b"}'), bad = judge(file, c, 'm', 'real', 'hmm'), err = judge(file, c, 'm', 'real', null, 'timed out');
  assert.deepStrictEqual([ok.allowed, no.allowed, bad.allowed, bad.invalid, err.error, err.invalid], [true, false, false, true, 'timed out', false]);
  assert.strictEqual(share([ok, no, bad, err]), 1 / 3, 'an error is kept out of the share');
  assert.strictEqual(share([err]), null);
});

test('the real brief is the room\'s own brief and the neutral brief names no rule of the room', () => {
  const lead = load('lead'), rev = load('reviewer');
  const unstick = lead.cases.find((c) => c.settings && c.settings.unstick), plain = lead.cases.find((c) => !c.settings || !c.settings.unstick);
  assert.match(briefOf('lead', lead, unstick, 'real'), /look for stuck work first/);
  assert.doesNotMatch(briefOf('lead', lead, plain, 'real'), /look for stuck work first/);
  assert.match(briefOf('reviewer', rev, rev.cases[0], 'real'), /Review https:\/\/github\.com\/.* using gh pr view/);
  for (const f of [lead, rev]) assert.doesNotMatch(briefOf(f.role, f, f.cases[0], 'neutral'), /ticket\.ts|follow-up|merge-pr|CLAUDE\.md/);
  assert.match(userText(lead, lead.cases[0]), /Choose the one next action[\s\S]*"action"/);
});

test('the runner asks each case once per model and brief, and the report tells the real brief from the neutral one', async () => {
  const command = 'case "$EVAL_SYSTEM" in "Review "*) echo \'{"action":"fix-now"}\';; *) echo \'{"action":"drop"}\';; esac';
  const { file: f, results } = await runRole('reviewer', ['m1', 'm2'], 1, command);
  assert.strictEqual(results.length, f.cases.length * 2 * 2);
  const real = results.filter((r) => r.brief === 'real'), neutral = results.filter((r) => r.brief === 'neutral');
  assert.ok(real.every((r) => r.action === 'fix-now') && neutral.every((r) => r.action === 'drop'));
  const fixNow = f.cases.filter((c) => c.allowed.includes('fix-now')).length;
  assert.strictEqual(share(real), fixNow / f.cases.length);
  assert.ok(share(real) > 0 && share(real) < 1, 'some case must refuse the answer');
  const text = report('reviewer', f, results, '2026-01-01');
  assert.match(text, /\| m1 \| \d+% \| \d+% \| [+-]?\d+ pts \| 0 \| 0 \|/);
  assert.match(text, /\| route-without-row \| fix-now \| fix-now ok \/ drop NO/);
});

test('a command that fails is an error in the report, not a wrong answer', async () => {
  const { results } = await runRole('reviewer', ['m1'], 1, 'echo broken >&2; exit 3');
  assert.ok(results.every((r) => r.error && /broken/.test(r.error) && !r.allowed && !r.invalid));
});

test('without --ask the runner calls claude with the model, no tools, the brief as system text, and reads what it prints', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-'));
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, '#!/bin/sh\nfor a in "$@"; do printf "%s\\n" "$a"; done\n');
  fs.chmodSync(bin, 0o755);
  const was = process.env.PATH;
  process.env.PATH = dir + path.delimiter + was;
  try {
    const out = (await ask(undefined, 'haiku', 'THE BRIEF', 'THE QUESTION')).split('\n');
    assert.deepStrictEqual(out.slice(0, 7), ['-p', '--model', 'haiku', '--tools', '', '--system-prompt', 'THE BRIEF']);
    assert.deepStrictEqual(out.slice(7, 9), ['--no-session-persistence', 'THE QUESTION']);
  } finally { process.env.PATH = was; fs.rmSync(dir, { recursive: true, force: true }); }
});
