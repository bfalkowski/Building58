// The nightly flaky list (its workflow, flaky-nightly.yml, is pushed by the person). The workflow runs bun run test 5 times on main
// and keeps each run's log in one folder. A plain function with no side effects, so the tests run it without
// GitHub.
//
//   plan({ logs, standing }) -> { entries: [{ name, count, total, known }], note }
//
// logs is the text of each run. A test counts once for each run it failed in, so two runs that fail the same
// test make one entry with count 2, never two entries. The names are read as relay/flake-plan.ts reads a failed
// job's log (a file name stands in when a log, such as a timeout, names no test). standing is the text of the
// standing Flaky ticket's last note. A test on it is counted again (total adds the night's count to its old
// total) and marked known, and is not filed as a new ticket. Entries sort by count, most first. A night with no
// failure gives no entries and a note of null, so nothing is posted.
// As a command: bun relay/flaky-nightly.ts LOGDIR [--standing FILE] prints { entries, note } as JSON on one line.
// The workflow posts the note on the standing Flaky issue, and a session adds it to the standing ticket with
// ticket.ts note "Flaky" --body -.
import fs from 'fs';
import path from 'path';
import { testsOf } from './flake-plan';

const LINE = /^- (.+?): (?:\d+ of \d+ runs tonight, (\d+) in all(?: \(already on the list\))?|(\d+))\s*$/;

function parseList(text) {
  const list = new Map();
  for (const line of String(text || '').split('\n')) {
    const m = line.match(LINE);
    if (m) list.set(m[1], Number(m[2] ?? m[3]));
  }
  return list;
}

function plan({ logs, standing }) {
  const old = parseList(standing);
  const counts = new Map();
  for (const log of logs) {
    const { names, files } = testsOf(log);
    for (const name of names.length ? names : files) counts.set(name, (counts.get(name) || 0) + 1);
  }
  const entries = [...counts].map(([name, count]) => ({ name, count, total: count + (old.get(name) || 0), known: old.has(name) }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  if (!entries.length) return { entries, note: null };
  const lines = entries.map((e) => '- ' + e.name + ': ' + e.count + ' of ' + logs.length + ' runs tonight, ' + e.total + ' in all' + (e.known ? ' (already on the list)' : ''));
  return { entries, note: 'Flaky tests on main, from ' + logs.length + ' runs of bun run test:\n' + lines.join('\n') };
}

function main(argv) {
  const dir = argv.find((a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--standing');
  if (!dir) { console.error('Use: flaky-nightly.ts LOGDIR [--standing FILE]'); process.exit(2); }
  const i = argv.indexOf('--standing');
  const standing = i < 0 ? '' : fs.readFileSync(argv[i + 1], 'utf8');
  const logs = fs.readdirSync(dir).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  console.log(JSON.stringify(plan({ logs, standing })));
}

if (import.meta.main) main(process.argv.slice(2));
export { plan, parseList };
