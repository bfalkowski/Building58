// A test must not run relay/ticket.ts with execFileSync or spawnSync, on one line or split over several. The call blocks the test's event loop, and a run of them
// outlasts the relay's 5 second keep-alive, so the next R.call goes out on a closed connection (ECONNRESET).
// Use async execFile. OFFENDERS names the files that still do it. The list may only shrink.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const OFFENDERS = [
  'chat.test.ts',
  'coo.test.ts',
  'floor.test.ts',
  'lead-order.test.ts',
  'lead-start.test.ts',
  'lead-stop.test.ts',
  'lead-tired.test.ts',
  'pm-order.test.ts',
  'pr-watch.test.ts',
  'security.test.ts',
  'ticket-filing-checks.test.ts',
  'ticket-order.test.ts',
  'ticket-twins.test.ts',
  'tickets.test.ts',
  'told-stuck-relay.test.ts',
];

const RUNS_NODE = /^\s*('node'|"node"|'bun'|"bun"|(?:H\.)?bun\(\)|process\.execPath|'\/bin\/sh')/;
const NAMES_CLI = /ticket\.ts|\bCLI\b/;
const SYNC_CALL = /\b(execFileSync|spawnSync)\(/g;

function callEnd(source, from) {
  let depth = 1, quote = '';
  for (let i = from; i < source.length; i++) {
    const c = source[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return source.length;
}

function syncTicketCalls(source) {
  const calls = [];
  for (const m of source.matchAll(SYNC_CALL)) {
    const start = m.index + m[0].length;
    const text = source.slice(start, callEnd(source, start));
    if (RUNS_NODE.test(text) && NAMES_CLI.test(text)) calls.push({ line: source.slice(0, m.index).split('\n').length, text });
  }
  return calls;
}

test('the scan finds a sync run of ticket.ts and leaves other calls alone', () => {
  assert.strictEqual(syncTicketCalls("execFileSync('node', [CLI, 'floor'], {})").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync(bun(), [CLI, 'floor'], {})").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync('node', [path.join(ROOT, 'relay', 'ticket.ts'), 'list'])").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync('/bin/sh', ['-c', 'node \"$CLI\" create'])").length, 1);
  assert.strictEqual(syncTicketCalls("spawnSync(process.execPath, [CLI, 'edit'], { env })").length, 1);
  assert.strictEqual(syncTicketCalls("const run = (a) => spawnSync(H.bun(), [CLI, ...a], {})").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync(\n  'node',\n  [CLI, 'floor'],\n  {},\n)").length, 1, 'a call split over lines');
  assert.strictEqual(syncTicketCalls("execFileSync(\n  process.execPath,\n  [path.join(ROOT, 'relay', 'ticket.ts')],\n)").length, 1);
  assert.strictEqual(syncTicketCalls("await execFileAsync('node', [CLI, 'floor'], {})").length, 0);
  assert.strictEqual(syncTicketCalls("execFileSync('git', ['-C', dir, 'status'])").length, 0);
  assert.strictEqual(syncTicketCalls("execFileSync('node', [hook, '--install'])").length, 0);
  assert.strictEqual(syncTicketCalls("execFileSync('node', [hook, '--install'])\nconst x = CLI").length, 0, 'CLI after the call does not count');
  assert.strictEqual(syncTicketCalls("spawnSync(process.execPath, ['-e', 'x'], {})\nconst CLI = 1").length, 0);
});

const found = fs.readdirSync(import.meta.dirname).filter((f) => /\.(c|m)?[jt]s$/.test(f) && f !== path.basename(import.meta.filename))
  .filter((f) => syncTicketCalls(fs.readFileSync(path.join(import.meta.dirname, f), 'utf8')).length > 0).sort();

test('no test file outside OFFENDERS runs ticket.ts with a sync call', () => {
  const fresh = found.filter((f) => !OFFENDERS.includes(f));
  assert.deepStrictEqual(fresh, [], 'Run ticket.ts with async execFile (promisify it) in ' + fresh.join(', ') + ', so the test does not block its event loop. Do not add the file to OFFENDERS.');
});

test('every file in OFFENDERS still runs ticket.ts with a sync call', () => {
  const done = OFFENDERS.filter((f) => !found.includes(f));
  assert.deepStrictEqual(done, [], 'Remove ' + done.join(', ') + ' from OFFENDERS: it no longer blocks.');
});
