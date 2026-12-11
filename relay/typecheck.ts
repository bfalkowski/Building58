#!/usr/bin/env bun
// The type check (docs/constitution.md article 9, ticket 1385). tsc --noEmit checks the JavaScript in relay/,
// office/ and shared/ as it is, with the settings in tsconfig.json: allowJs and checkJs, strict off, and no
// file renamed. Many files have type errors today, so tsc-baseline.json holds the count for each file,
// the same way eslint-suppressions.json holds lint's. The check fails when:
// - a file has more errors than its count (a file the baseline does not name has a count of 0);
// - a file has fewer errors than its count, so the count must come down in the same pull request
//   (bun relay/typecheck.ts --lower writes the lower counts, and nothing here ever raises one);
// - any file uses syntax Node cannot strip or a module form tsconfig.json does not allow, whatever its
//   count (ALWAYS: erasableSyntaxOnly and verbatimModuleSyntax), so a relay .ts file runs with no build step;
// - tsc reports an error with no file, such as a bad setting in tsconfig.json;
// - tsc did not finish (its output goes to files, not pipes: a pipe lost the end of the output when tsc exited on CI): run() refuses any result unless tsc exited 0 or 2 with no signal (a crash, a kill or the
//   600 second limit), with tsc's stderr and the exit code or signal in the message, so a tsc that died
//   halfway never counts as a full result with lower counts.
// relay/test/typecheck.test.js fails when a count in tsc-baseline.json is higher than at the merge base with main.
//
//   bun relay/typecheck.ts           checks this checkout, as CI's pipeline job does (bun run typecheck)
//   bun relay/typecheck.ts --lower   lowers each count to what tsc finds now, and writes nothing (exit 1) while the
//                                    check has any problem, so a baseline never takes in errors that CI would fail
//
// A file renamed with git mv since the merge base with origin/main keeps its old file's count (renames,
// carry), so a relay file renamed to .ts with some errors fixed passes, and --lower moves its count to
// the new name. A .js file gone and a .ts, .mts or .cts file of the same name added counts as a rename
// even when typing it changed most lines, and so does any rename git finds. The ratchet test carries
// renames the same way.
//
// Update (relay/update.ts) runs checkCommit on the commit it would pull, in a worktree of the relay's
// folder, before it moves the folder or restarts the relay, and refuses the Update when it has problems.
// It uses the packages in the relay's own node_modules, so it does not check a commit whose lockfile
// (bun.lock, or package-lock.json before it) differs from the folder's: that commit's packages are not
// installed until the pull.
// A commit with no tsconfig.json, and a folder with no TypeScript (the container image installs no dev
// tools), are not checked either: checkCommit says it skipped and why. On Windows the node_modules link
// is a junction, which needs no admin rights, and tsc's \r\n line ends are read like \n.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { git } from './ref-mend.ts';

const BASELINE = 'tsc-baseline.json';
const CONFIG = 'tsconfig.json';
const ALWAYS = new Set(['TS1286', 'TS1287', 'TS1294', 'TS1295', 'TS1484', 'TS1485']);
const LINE = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
const LOOSE = /^error (TS\d+): (.*)$/;

function tscIn(dir) {
  try { return require.resolve('typescript/bin/tsc', { paths: [dir] }); } catch (e) { return null; }
}

function parse(output) {
  const counts: Record<string, any> = {}, always: any[] = [], loose: any[] = [];
  for (const line of String(output).split(/\r?\n/)) {
    const m = line.match(LINE);
    if (m) {
      const file = m[1].split(path.sep).join('/');
      counts[file] = (counts[file] || 0) + 1;
      if (ALWAYS.has(m[4])) always.push(file + ':' + m[2] + ': ' + m[4] + ' ' + m[5]);
      continue;
    }
    const l = line.match(LOOSE);
    if (l) loose.push(l[1] + ' ' + l[2]);
  }
  const total = Object.values<any>(counts).reduce((a, b) => a + b, 0);
  return { counts, always, loose, total };
}

function run(dir, tsc?): Promise<any> {
  const bin = tsc || tscIn(dir);
  if (!bin) return Promise.reject(new Error('TypeScript is not installed in ' + dir + '. Run bun install.'));
  return new Promise((resolve, reject) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-tsc-out-'));
    const outFile = path.join(tmp, 'stdout'), errFile = path.join(tmp, 'stderr');
    const out = fs.openSync(outFile, 'w'), err = fs.openSync(errFile, 'w');
    let ended = false;
    const done = (fn) => { if (ended) return; ended = true; fs.closeSync(out); fs.closeSync(err); fn(); };
    const child = spawn(process.execPath, [bin, '-p', dir, '--noEmit', '--pretty', 'false'], { cwd: dir, stdio: ['ignore', out, err], timeout: 600000 });
    const finish = (code, signal, spawnError?) => done(() => {
      const stdout = fs.readFileSync(outFile, 'utf8'), stderr = fs.readFileSync(errFile, 'utf8');
      fs.rmSync(tmp, { recursive: true, force: true });
      if (spawnError || signal || (code !== 0 && code !== 2)) {
        const how = spawnError ? 'did not start: ' + spawnError.message : signal ? 'was stopped by ' + signal : 'exited with exit code ' + code;
        return reject(new Error('tsc failed in ' + dir + ': it ' + how + '. ' + stderr.trim()));
      }
      resolve(parse(stdout));
    });
    child.on('error', (e) => finish(null, null, e));
    child.on('close', (code, signal) => finish(code, signal));
  });
}

function readBaseline(dir) {
  const file = path.join(dir, BASELINE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

function compare(baseline, counts) {
  const over: any[] = [], under: any[] = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(counts)])) {
    const was = baseline[file] || 0, now = counts[file] || 0;
    if (now > was) over.push({ file, was, now });
    else if (now < was) under.push({ file, was, now });
  }
  const byFile = (a, b) => (a.file < b.file ? -1 : 1);
  return { over: over.sort(byFile), under: under.sort(byFile) };
}

function carry(baseline, renamed) {
  const out = Object.assign({}, baseline);
  for (const [now, was] of Object.entries<any>(renamed || {})) {
    if (out[now] != null || out[was] == null) continue;
    out[now] = out[was];
    delete out[was];
  }
  return out;
}

async function renames(dir, base) {
  const parts = (await git(dir, ['diff', '--name-status', '--find-renames=40%', '-z', base])).split('\0').filter(Boolean);
  const renamed: Record<string, any> = {}, gone = new Set<any>(), added: any[] = [];
  for (let i = 0; i < parts.length; i++) {
    const status = parts[i][0];
    if (status === 'R' || status === 'C') { if (status === 'R') renamed[parts[i + 2]] = parts[i + 1]; i += 2; continue; }
    if (status === 'D') gone.add(parts[i + 1]);
    if (status === 'A') added.push(parts[i + 1]);
    i++;
  }
  for (const file of added) {
    const was = file.replace(/\.(c|m)?ts$/, '.js');
    if (was !== file && gone.has(was) && !renamed[file]) renamed[file] = was;
  }
  return renamed;
}

async function mergeBase(dir) {
  try { return await git(dir, ['merge-base', 'HEAD', 'origin/main']); } catch (e) { return null; }
}

function lowered(baseline, counts) {
  const out: Record<string, any> = {};
  for (const file of Object.keys(baseline).sort()) {
    const n = Math.min(baseline[file], counts[file] || 0);
    if (n > 0) out[file] = n;
  }
  return out;
}

function problems(found, baseline) {
  return [
    ...found.loose.map((l) => 'tsc: ' + l),
    ...found.always.map((l) => l + ' (Node cannot run this as it is, and no baseline allows it)'),
    ...compare(baseline, found.counts).over.map((o) => o.file + ' has ' + o.now + ' type errors, and ' + BASELINE + ' allows ' + o.was)
  ];
}

async function checkCommit(dir, sha) {
  const has = (file) => git(dir, ['cat-file', '-e', sha + ':' + file]).then(() => true, () => false);
  if (!(await has(CONFIG))) return { skipped: sha.slice(0, 7) + ' has no ' + CONFIG + '.' };
  const tsc = tscIn(dir);
  if (!tsc) return { skipped: 'TypeScript is not installed in ' + dir + '.' };
  const sameLock = await git(dir, ['diff', '--quiet', 'HEAD', sha, '--', 'bun.lock', 'package-lock.json']).then(() => true, () => false);
  if (!sameLock) return { skipped: sha.slice(0, 7) + ' changes its lockfile, and its packages are not installed until the pull.' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-typecheck-'));
  const tree = path.join(tmp, 'tree');
  const link = path.join(tree, 'node_modules');
  try {
    await git(dir, ['worktree', 'add', '--detach', '--quiet', tree, sha], { timeout: 120000 });
    fs.symlinkSync(path.join(dir, 'node_modules'), link, process.platform === 'win32' ? 'junction' : 'dir');
    const found = await run(tree, tsc);
    return { problems: problems(found, readBaseline(tree)), total: found.total };
  } finally {
    fs.rmSync(link, { force: true });
    await git(dir, ['worktree', 'remove', '--force', tree]).catch(() => {});
    fs.rmSync(tmp, { recursive: true, force: true });
    await git(dir, ['worktree', 'prune']).catch(() => {});
  }
}

async function main(args) {
  const dir = path.join(import.meta.dirname, '..');
  const found = await run(dir);
  const base = await mergeBase(dir);
  const baseline = carry(readBaseline(dir), base ? await renames(dir, base) : {});
  if (args.includes('--lower')) {
    const refused = problems(found, baseline);
    if (refused.length) {
      for (const p of refused) console.log('  ' + p);
      console.log('Fix these first: --lower writes only when the check passes.');
      return 1;
    }
    const next = lowered(baseline, found.counts);
    fs.writeFileSync(path.join(dir, BASELINE), JSON.stringify(next, null, 2) + '\n');
    console.log('Wrote ' + BASELINE + ': ' + Object.values<any>(next).reduce((a, b) => a + b, 0) + ' errors in ' + Object.keys(next).length + ' files.');
    return 0;
  }
  const bad = problems(found, baseline);
  const under = compare(baseline, found.counts).under;
  console.log('Type check: ' + found.total + ' errors in ' + Object.keys(found.counts).length + ' files, against ' + BASELINE + '.');
  for (const p of bad) console.log('  ' + p);
  for (const u of under) console.log('  ' + u.file + ' has ' + u.now + ' type errors, fewer than the ' + u.was + ' in ' + BASELINE + '. Good. Lower the count: bun relay/typecheck.ts --lower');
  if (bad.length) console.log('Fix the new type errors. Do not raise a count in ' + BASELINE + '. Run bun x tsc -p . --noEmit to see each one.');
  return bad.length || under.length ? 1 : 0;
}

if (import.meta.main) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });

export { BASELINE, ALWAYS, tscIn, parse, run, readBaseline, compare, carry, renames, mergeBase, lowered, problems, checkCommit };
