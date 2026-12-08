#!/usr/bin/env node
// The type check (docs/constitution.md article 9, ticket 1385). tsc --noEmit checks the JavaScript in relay/,
// office/ and shared/ as it is, with the settings in tsconfig.json: allowJs and checkJs, strict off, and no
// file renamed. Many files have type errors today, so tsc-baseline.json holds the count for each file,
// the same way eslint-suppressions.json holds lint's. The check fails when:
// - a file has more errors than its count (a file the baseline does not name has a count of 0);
// - a file has fewer errors than its count, so the count must come down in the same pull request
//   (node relay/typecheck.js --lower writes the lower counts, and nothing here ever raises one);
// - any file uses syntax Node cannot strip or a module form tsconfig.json does not allow, whatever its
//   count (ALWAYS: erasableSyntaxOnly and verbatimModuleSyntax), so a relay .mts file runs on Node with no build step;
// - tsc reports an error with no file, such as a bad setting in tsconfig.json.
// relay/test/typecheck.test.js fails when a count in tsc-baseline.json is higher than at the merge base with main.
//
//   node relay/typecheck.js           checks this checkout, as CI's pipeline job does (npm run typecheck)
//   node relay/typecheck.js --lower   lowers each count to what tsc finds now
//
// Update (relay/update.js) runs checkCommit on the commit it would pull, in a worktree of the relay's
// folder, before it moves the folder or restarts the relay, and refuses the Update when it has problems.
// It uses the TypeScript in the relay's own node_modules, so a commit that moves TypeScript to a new version
// is checked with the old one once. A commit with no tsconfig.json, and a folder with no TypeScript (the
// container image installs no dev tools), are not checked: checkCommit says it skipped and why.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { git } = require('./ref-mend.js');

const BASELINE = 'tsc-baseline.json';
const CONFIG = 'tsconfig.json';
const ALWAYS = new Set(['TS1286', 'TS1287', 'TS1294', 'TS1295', 'TS1484', 'TS1485']);
const LINE = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
const LOOSE = /^error (TS\d+): (.*)$/;

function tscIn(dir) {
  try { return require.resolve('typescript/bin/tsc', { paths: [dir] }); } catch (e) { return null; }
}

function parse(output) {
  const counts = {}, always = [], loose = [];
  for (const line of String(output).split('\n')) {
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
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { counts, always, loose, total };
}

function run(dir, tsc) {
  const bin = tsc || tscIn(dir);
  if (!bin) return Promise.reject(new Error('TypeScript is not installed in ' + dir + '. Run npm ci.'));
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [bin, '-p', dir, '--noEmit', '--pretty', 'false'], { cwd: dir, maxBuffer: 64 * 1024 * 1024, timeout: 600000 }, (err, stdout, stderr) => {
      const found = parse(stdout);
      if (err && !found.total && !found.loose.length) return reject(new Error('tsc failed in ' + dir + ': ' + String(stderr || err.message).trim()));
      resolve(found);
    });
  });
}

function readBaseline(dir) {
  const file = path.join(dir, BASELINE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

function compare(baseline, counts) {
  const over = [], under = [];
  for (const file of new Set([...Object.keys(baseline), ...Object.keys(counts)])) {
    const was = baseline[file] || 0, now = counts[file] || 0;
    if (now > was) over.push({ file, was, now });
    else if (now < was) under.push({ file, was, now });
  }
  const byFile = (a, b) => (a.file < b.file ? -1 : 1);
  return { over: over.sort(byFile), under: under.sort(byFile) };
}

function lowered(baseline, counts) {
  const out = {};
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-typecheck-'));
  const tree = path.join(tmp, 'tree');
  const link = path.join(tree, 'node_modules');
  try {
    await git(dir, ['worktree', 'add', '--detach', '--quiet', tree, sha], { timeout: 120000 });
    fs.symlinkSync(path.join(dir, 'node_modules'), link, 'dir');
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
  const dir = path.join(__dirname, '..');
  const found = await run(dir);
  const baseline = readBaseline(dir);
  if (args.includes('--lower')) {
    const next = lowered(baseline, found.counts);
    fs.writeFileSync(path.join(dir, BASELINE), JSON.stringify(next, null, 2) + '\n');
    console.log('Wrote ' + BASELINE + ': ' + Object.values(next).reduce((a, b) => a + b, 0) + ' errors in ' + Object.keys(next).length + ' files.');
    return 0;
  }
  const bad = problems(found, baseline);
  const under = compare(baseline, found.counts).under;
  console.log('Type check: ' + found.total + ' errors in ' + Object.keys(found.counts).length + ' files, against ' + BASELINE + '.');
  for (const p of bad) console.log('  ' + p);
  for (const u of under) console.log('  ' + u.file + ' has ' + u.now + ' type errors, fewer than the ' + u.was + ' in ' + BASELINE + '. Good. Lower the count: node relay/typecheck.js --lower');
  if (bad.length) console.log('Fix the new type errors. Do not raise a count in ' + BASELINE + '. Run npx tsc -p . --noEmit to see each one.');
  return bad.length || under.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 1; });

module.exports = { BASELINE, ALWAYS, tscIn, parse, run, readBaseline, compare, lowered, problems, checkCommit };
