#!/usr/bin/env bun
// Mutation testing of the plan modules (docs/constitution.md article 9, ticket 1413). A test is only fair if it can
// fail, so each relay/*-plan.ts runs against its own tests twice over:
// - the positive control: the real code, and every test must pass;
// - the negative controls: small wrong versions of the code (mutants), each run on its own, and each must make a test fail.
// A mutant that passes every test survived: no test row guards that line. The score of a module is the mutants
// caught over the mutants made, and mutation-baseline.json holds it for each module, the way tsc-baseline.json
// holds a count of type errors. The tool is a small mutator over the TypeScript syntax tree (the typescript
// package is already a dev dependency) and relay/mutation-preload.ts, which swaps the text at load time, so no
// file on disk is ever changed and a run that is killed leaves nothing half done. StrykerJS was not used: it adds
// hundreds of packages and its Bun support is not a sure thing, where this is 200 lines on what is here.
//
// Operators (mutantsOf):
//   comparison     > to >=, >= to >, < to <=, <= to <, === to !==, !== to ===, == to !=, != to ==
//   logic          && to ||, || to &&, a leading ! removed, true to false, false to true
//   arithmetic     + to -, - to +, * to /, / to *
//   condition      the condition of an if or a ?: made true, and made false
//   return         the value of a return made null
//   statement      an expression statement deleted
// A mutant whose tests run past the
// time limit (5 times the positive control, at least 10 seconds) counts as caught, as an endless loop is a wrong answer.
// Each module runs against its own relay/test/<name>.test.ts, or the files in TESTS when its tests have another name
// (monitor-plan runs against relay/test/monitor.test.ts, which also holds the tests of the monitor's loop).
//
//   bun relay/mutation.ts                 every plan module, compared with mutation-baseline.json (exit 1 on a lower score,
//                                         a red positive control, or a module the baseline does not name)
//   bun relay/mutation.ts <plan module> ...   only those modules
//   bun relay/mutation.ts --update        writes the scores found, and refuses (exit 1) to write a lower one
//   bun relay/mutation.ts --survivors     also prints each mutant that survived, with its line
// MUTATION_JOBS sets how many mutants run at once (the cores minus one). MUTATION_ROOT names another project folder, with
// its own relay/ and mutation-baseline.json, for the tests of relay/mutation-changed.ts.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import ts from 'typescript';
import { withoutRoom } from './test/helpers.ts';

const ROOT = process.env.MUTATION_ROOT || path.join(import.meta.dirname, '..');
const BASELINE = 'mutation-baseline.json';
const PRELOAD = path.join(import.meta.dirname, 'mutation-preload.ts');
const TESTS: Record<string, string[]> = {
  'acceptance-plan': ['acceptance'],
  'findings-plan': ['findings'],
  'goal-plan': ['goal'],
  'flake-plan': ['flake-rerun'],
  'health-plan': ['room-health'],
  'incident-plan': ['incidents'],
  'main-red-plan': ['main-red'],
  'manager-jams-plan': ['manager-jams'],
  'manager-retro-plan': ['manager-retro'],
  'monitor-plan': ['monitor'],
  'moves-outcome-plan': ['moves-outcome'],
  'pause-months-plan': ['pause-months'],
  'ready-plan': ['ready'],
  'rework-plan': ['rework'],
  'uptime-plan': ['room-uptime'],
};
const SWAPS: Record<number, string> = {
  [ts.SyntaxKind.GreaterThanToken]: '>=', [ts.SyntaxKind.GreaterThanEqualsToken]: '>',
  [ts.SyntaxKind.LessThanToken]: '<=', [ts.SyntaxKind.LessThanEqualsToken]: '<',
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: '!==', [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '===',
  [ts.SyntaxKind.EqualsEqualsToken]: '!=', [ts.SyntaxKind.ExclamationEqualsToken]: '==',
  [ts.SyntaxKind.AmpersandAmpersandToken]: '||', [ts.SyntaxKind.BarBarToken]: '&&',
  [ts.SyntaxKind.PlusToken]: '-', [ts.SyntaxKind.MinusToken]: '+',
  [ts.SyntaxKind.AsteriskToken]: '/', [ts.SyntaxKind.SlashToken]: '*',
};

export type Mutant = { line: number; start: number; end: number; text: string; was: string };

export function mutantsOf(source: string, name = 'file.ts'): Mutant[] {
  const tree = ts.createSourceFile(name, source, ts.ScriptTarget.ES2024, true, ts.ScriptKind.TS);
  const found: Mutant[] = [];
  const add = (start: number, end: number, text: string) => {
    found.push({ line: tree.getLineAndCharacterOfPosition(start).line + 1, start, end, text, was: source.slice(start, end) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isBinaryExpression(node) && SWAPS[node.operatorToken.kind]) add(node.operatorToken.getStart(tree), node.operatorToken.end, SWAPS[node.operatorToken.kind]);
    if (node.kind === ts.SyntaxKind.TrueKeyword) add(node.getStart(tree), node.end, 'false');
    if (node.kind === ts.SyntaxKind.FalseKeyword) add(node.getStart(tree), node.end, 'true');
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) add(node.getStart(tree), node.operand.getStart(tree), '');
    if ((ts.isIfStatement(node) || ts.isConditionalExpression(node))) {
      const cond = ts.isIfStatement(node) ? node.expression : node.condition;
      add(cond.getStart(tree), cond.end, 'true');
      add(cond.getStart(tree), cond.end, 'false');
    }
    if (ts.isReturnStatement(node) && node.expression && node.expression.getText(tree) !== 'null') add(node.expression.getStart(tree), node.expression.end, 'null');
    if (ts.isExpressionStatement(node) && !ts.isStringLiteral(node.expression)) add(node.getStart(tree), node.end, ';');
    ts.forEachChild(node, visit);
  };
  visit(tree);
  const seen = new Set<string>();
  return found
    .filter((m) => { const key = m.start + ':' + m.end + ':' + m.text; if (seen.has(key)) return false; seen.add(key); return true; })
    .sort((a, b) => a.start - b.start || a.end - b.end || a.text.localeCompare(b.text));
}

export const planModules = (root = ROOT) => fs.readdirSync(path.join(root, 'relay')).filter((f) => /-plan\.ts$/.test(f)).sort().map((f) => 'relay/' + f);

export function testsFor(module: string, root = ROOT): string[] {
  const name = path.basename(module, '.ts');
  return (TESTS[name] || [name]).map((t) => 'relay/test/' + t + '.test.ts').filter((f) => fs.existsSync(path.join(root, f)));
}

export type Score = { made: number; caught: number };
export const percent = (s: Score) => (s.made ? Math.floor((1000 * s.caught) / s.made) / 10 : 100);
const lower = (a: Score, b: Score) => a.caught * b.made < b.caught * a.made;

export function compare(baseline: Record<string, Score>, now: Record<string, Score>) {
  const down: string[] = [], missing: string[] = [], up: string[] = [];
  for (const [file, score] of Object.entries(now)) {
    const was = baseline[file];
    if (!was) { missing.push(file); continue; }
    if (lower(score, was)) down.push(file + ': ' + percent(was) + '% (' + was.caught + ' of ' + was.made + ') went down to ' + percent(score) + '% (' + score.caught + ' of ' + score.made + ')');
    else if (lower(was, score)) up.push(file);
  }
  return { down, missing, up };
}

type Run = { ok: boolean; ms: number; late: boolean };

function runTests(tests: string[], env: Record<string, string>, limit: number, root: string): Promise<Run> {
  return new Promise((resolve) => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-mutation-')));
    const started = Date.now();
    const clean = Object.fromEntries(Object.entries(withoutRoom(process.env)).filter(([k]) => !['PORT', 'HOST', 'NODE_TEST_CONTEXT'].includes(k)));
    const group = process.platform !== 'win32';
    const child = spawn(process.execPath, ['test', '--timeout=60000', '--preload', PRELOAD, ...tests], { cwd: root, env: { ...clean, HOME: home, TEST_SLOTS: '0', ...env }, stdio: 'ignore', detached: group });
    let late = false, over = false;
    const stop = () => { try { if (group) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch (e) { return; } };
    const timer = setTimeout(() => { late = true; stop(); }, limit);
    const end = (code: number | null) => {
      if (over) return;
      over = true; clearTimeout(timer); stop();
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      resolve({ ok: code === 0 && !late, ms: Date.now() - started, late });
    };
    child.on('close', end);
    child.on('error', () => end(1));
  });
}

export type Result = { module: string; tests: string[]; green: boolean; made: number; caught: number; survivors: Mutant[] };

export async function mutate(modules: string[], { jobs = 1, root = ROOT }: { jobs?: number; root?: string } = {}): Promise<Result[]> {
  const results: Result[] = [];
  const queue: { result: Result; mutant: Mutant; limit: number; file: string }[] = [];
  for (const module of modules) {
    const file = path.join(root, module);
    const tests = testsFor(module, root);
    const result: Result = { module, tests, green: false, made: 0, caught: 0, survivors: [] };
    results.push(result);
    if (!tests.length) { continue; }
    const control = await runTests(tests, {}, 600000, root);
    result.green = control.ok;
    if (!control.ok) { continue; }
    const limit = Math.max(10000, control.ms * 5);
    const mutants = mutantsOf(fs.readFileSync(file, 'utf8'), module);
    result.made = mutants.length;
    for (const mutant of mutants) queue.push({ result, mutant, limit, file });
  }
  let next = 0;
  const worker = async () => {
    while (next < queue.length) {
      const { result, mutant, limit, file } = queue[next++];
      const run = await runTests(result.tests, { MUTANT_FILE: file, MUTANT_START: String(mutant.start), MUTANT_END: String(mutant.end), MUTANT_TEXT: mutant.text }, limit, root);
      if (run.ok) result.survivors.push(mutant); else result.caught++;
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, worker));
  for (const r of results) r.survivors.sort((a, b) => a.start - b.start);
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--')));
  const asked = args.filter((a) => !a.startsWith('--'));
  const modules = asked.length ? asked : planModules();
  const file = path.join(ROOT, BASELINE);
  const baseline: Record<string, Score> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const jobs = Number(process.env.MUTATION_JOBS) || Math.max(1, os.availableParallelism() - 1);
  const results = await mutate(modules, { jobs });
  const now: Record<string, Score> = {};
  const problems: string[] = [];
  for (const r of results) {
    if (!r.tests.length) { problems.push(r.module + ' has no test file. Name it in TESTS in relay/mutation.ts.'); continue; }
    if (!r.green) { problems.push(r.module + ': a test fails on the real code (positive control), so its score means nothing. Fix the test first.'); continue; }
    now[r.module] = { made: r.made, caught: r.caught };
    process.stdout.write(r.module.padEnd(32) + String(percent(now[r.module])).padStart(5) + '%  ' + r.caught + ' of ' + r.made + ' wrong versions caught, ' + r.tests.join(' ') + '\n');
    if (flags.has('--survivors')) for (const m of r.survivors) process.stdout.write('    survived line ' + m.line + ': ' + JSON.stringify(m.was) + ' to ' + JSON.stringify(m.text) + '\n');
  }
  const { down, missing, up } = compare(baseline, now);
  if (flags.has('--update')) {
    if (down.length || problems.length) {
      for (const p of [...down, ...problems]) process.stderr.write(p + '\n');
      process.stderr.write('Nothing written: --update never lowers a score.\n');
      process.exit(1);
    }
    const merged = { ...baseline, ...now };
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n');
    process.stdout.write('Wrote ' + BASELINE + '.\n');
    return;
  }
  for (const f of missing) problems.push(f + ' is not in ' + BASELINE + '. Run bun relay/mutation.ts --update.');
  problems.push(...down.map((d) => d + '. Add the assertion that catches each survivor (bun relay/mutation.ts ' + 'the-module --survivors).'));
  if (up.length) process.stdout.write('Higher than the baseline: ' + up.join(', ') + '. Run bun relay/mutation.ts --update to keep the gain.\n');
  if (problems.length) {
    for (const p of problems) process.stderr.write(p + '\n');
    process.exit(1);
  }
}

if (import.meta.main) await main();
