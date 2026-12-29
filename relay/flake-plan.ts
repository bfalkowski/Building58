// A red PR whose only failed checks are a known flaky test, as plain functions of what the relay already keeps, so the
// tests run them on made-up data. relay/flake.ts gathers the state and carries the actions out. See
//
//   testsOf(log)   the failing tests a failed job's log names: { names, files }, a file as .test.js or .test.ts. A file counts only
//     from a line that says it failed: "(FAIL)" in the browser job's file lines, its "failed:" summary, or a unit failure line
//     (not a pass line, a "##[group]file:" header, or a "--- file failed, run" line of a nested run). A name is read from "(fail) name", spec and TAP lines
//     A test file path under /tmp/ is dropped first: the test controls job makes a bad.test.ts there that fails on purpose (ticket 2060)
//   readable(tests)   the same tests, or none when no test name is read and more than 10 files are: a misread log
//   knownBy matches a file by its name without .js or .ts, so a ticket filed before a test moved to .ts still owns it
//   knownBy(tickets, tests)   the open flaky ticket that names each failing test, or each failing file when a log such as a
//     timeout names a file and no test; null if one is not named
//   changesFlake(ticket, changed)   true when a changed test file is one the ticket names, so the PR's own change may be the cause
//   decide({ p, rec })   what to do about a PR's pipeline p ({ open, head, state, failed }) and the record rec of its rerun:
//     forget  the PR is closed or has no head, or a new head came: drop the record
//     mark    the rerun head showed a state that is not red: a red after it is a second failure
//     second  it was rerun, a run since was not red, and it is red again: no second rerun
//     check   red with a failed check, never rerun: read the logs, and rerun once if every failed test is a known flake
//     tell    red and no rerun is coming (gh refused it, or no failed check is named to rerun), so its Dev is told
//     wait    nothing to do: not red, or rerun and nothing new shows yet
//   a red rerun that no poll saw run (seenNotRed never set) counts as second once RERUN_WAIT_MS has passed since the rerun, given now
//   told(rec, head, now, queued)   true when the head was told: delivered, still queued or not yet expired, or told by the review; false after a tell expired unread
//   after(rec, head, what)   the told record once the delivery ends: delivered sets delivered, anything else (expired, not ready) clears it so the head is told again
//   redText(pr, head)   what the Dev of a red head is told, once for each head (relay/flake.ts), with or without the PR watch
//   mergeOnly(commit)   true when the newest commit has two parents: a merge of the base. With a failing test the PR does not change, it is rerun once with no flaky ticket
//   ownFailure(tests, changed)   true when the PR changes a test file that failed: the failure is its own

const OPEN = ['triage', 'ready', 'started'];
const SPEC = /^\s*[✖✗×]\s+(.+?)(?:\s+\(\d+(?:\.\d+)?ms\))?\s*$/u;
const TAP = /^\s*not ok \d+ - (.+?)\s*(?:#.*)?$/;
const FILE = /([\w.-]+\.test\.(?:js|ts))\b/g;
const MIN_NAME = 8;

const FAIL_LINE = /^\s*#\s.*\(\d+(?:\.\d+)?m?s, FAIL\)/;
const SUMMARY = /^\s*#\s+\d+ test files?\b.*?\bfailed:\s*(.*)$/;
const PASS_LINE = /^\s*(?:#\s|[✔✓]\s|ok \d+\b|\(pass\)\s)/u;
const HEADER = /^\s*(?:##\[group\]|---\s)/;
const BUN_FAIL = /^\s*\(fail\)\s+(.+?)(?:\s+\[\d+(?:\.\d+)?m?s\])?\s*$/;

const PREFIX = /^[^\t\n]*\t[^\t\n]*\t\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/u;
const TMP = /\S*\/tmp\/\S*\.test\.(?:js|ts)/g;
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[\\d;]*m', 'g');

function testsOf(log) {
  const names = new Set(), files = new Set();
  for (const raw of String(log || '').split('\n')) {
    const line = raw.replace(PREFIX, '').replace(ANSI, '').replace(TMP, '');
    const summary = line.match(SUMMARY);
    const failLine = FAIL_LINE.test(line);
    if (summary) { for (const f of summary[1].matchAll(FILE)) files.add(f[1]); continue; }
    if (HEADER.test(line) || (PASS_LINE.test(line) && !failLine)) continue;
    const m = line.match(BUN_FAIL) || line.match(SPEC) || line.match(TAP);
    if (m && m[1].length >= MIN_NAME && !/\.test\.(?:js|ts)$/.test(m[1]) && !/^(?:tests?|suites?|pass|fail)\b/i.test(m[1])) names.add(m[1].trim());
    for (const f of line.matchAll(FILE)) files.add(f[1]);
  }
  return { names: [...names], files: [...files] };
}

const MAX_FILES_WITHOUT_NAME = 10;
const readable = (tests) => (tests.names.length || tests.files.length <= MAX_FILES_WITHOUT_NAME ? tests : { names: [], files: [] });

const stem = (file) => file.replace(/\.(?:js|ts)$/, '');
const flaky = (t) => t.kind === 'flaky' || (Array.isArray(t.labels) && t.labels.includes('flaky'));
const says = (t, text) => (String(t.title || '') + '\n' + String(t.body || '')).toLowerCase().includes(String(text).toLowerCase());
const titled = (t, text) => String(t.title || '').toLowerCase().includes(String(text).toLowerCase());

function knownBy(tickets, tests) {
  const open = (tickets || []).filter((t) => OPEN.includes(t.status));
  if (!tests || (!tests.names.length && !tests.files.length)) return null;
  const found = [];
  if (!tests.names.length) {
    for (const file of tests.files) {
      const t = open.find((x) => (flaky(x) && says(x, stem(file))) || titled(x, stem(file)));
      if (!t) return null;
      found.push(t);
    }
    return found[0];
  }
  for (const name of tests.names) {
    const t = open.find((x) => (flaky(x) && says(x, name)) || titled(x, name))
      || (tests.files.length === 1 ? open.find((x) => (flaky(x) && says(x, stem(tests.files[0]))) || titled(x, stem(tests.files[0]))) : null);
    if (!t) return null;
    found.push(t);
  }
  return found[0];
}

function changesFlake(ticket, changed) {
  return (changed || []).map((f) => f.split('/').pop()).some((f) => /\.test\.(?:js|ts)$/.test(f) && (says(ticket, stem(f)) || titled(ticket, stem(f))));
}

const RERUN_WAIT_MS = 30 * 60 * 1000;
const told = (rec, head, now, queued) => !!rec && rec.head === head && (rec.delivered !== false || !rec.expiresAt || now < rec.expiresAt || !!queued);

const after = (rec, head, what) => (!rec || rec.head !== head ? rec : what === 'delivered' ? Object.assign({}, rec, { delivered: true }) : null);

function decide({ p, rec, now }: { p: any, rec: any, now?: number }) {
  if (!p || p.open === false || !p.head) return { act: rec ? 'forget' : 'wait' };
  if (rec && rec.head !== p.head) return { act: 'forget' };
  if (rec && rec.refused) return { act: p.state === 'red' ? 'tell' : 'wait' };
  if (rec && p.state !== 'red' && !rec.seenNotRed) return { act: 'mark' };
  if (p.state !== 'red') return { act: 'wait' };
  if (!p.failed || !p.failed.length) return { act: rec ? 'wait' : 'tell' };
  if (rec) return { act: rec.seenNotRed || (now !== undefined && now - Date.parse(rec.at) >= RERUN_WAIT_MS) ? 'second' : 'wait' };
  return { act: 'check' };
}

const ownFailure = (tests, changed) => tests.files.some((f) => (changed || []).map((c) => c.split('/').pop()).includes(f));

const mergeOnly = (commit) => !!commit && Array.isArray(commit.parents) && commit.parents.length === 2;

const redText = (pr, head, lines?) => 'A check failed on your PR ' + pr + ' at ' + String(head).slice(0, 7) + '.' + (lines ? ' The failing checks:\n' + lines + '\nFix it on your branch, and push.' : ' Run gh pr checks ' + pr + ' to see which, fix it on your branch, and push.');

export { RERUN_WAIT_MS, told, after, redText, mergeOnly, testsOf, readable, knownBy, changesFlake, decide, ownFailure, flaky, says, OPEN };
