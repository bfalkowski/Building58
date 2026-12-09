// A test must not run relay/ticket.js with execFileSync. The call blocks the test's event loop, and a run of them
// outlasts the relay's 5 second keep-alive, so the next R.call goes out on a closed connection (ECONNRESET).
// Use async execFile. OFFENDERS names the files that still do it. The list may only shrink.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const OFFENDERS = [
  'chat.test.js',
  'coo.test.js',
  'floor.test.js',
  'lead-order.test.js',
  'lead-start.test.js',
  'lead-stop.test.js',
  'lead-tired.test.js',
  'pm-order.test.js',
  'pr-watch.test.js',
  'security.test.js',
  'ticket-edit.test.js',
  'ticket-filing-checks.test.js',
  'ticket-order.test.js',
  'ticket-proposals.test.js',
  'ticket-twins.test.js',
  'tickets.test.js',
  'told-stuck-relay.test.js',
];

const RUNS_NODE = /execFileSync\(\s*('node'|"node"|'bun'|"bun"|bun\(\)|process\.execPath|'\/bin\/sh')/;
const NAMES_CLI = /ticket\.js|\bCLI\b/;

function syncTicketCalls(source) {
  return source.split('\n').map((text, i) => ({ line: i + 1, text })).filter((l) => RUNS_NODE.test(l.text) && NAMES_CLI.test(l.text));
}

test('the scan finds a sync run of ticket.js and leaves other calls alone', () => {
  assert.strictEqual(syncTicketCalls("execFileSync('node', [CLI, 'floor'], {})").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync(bun(), [CLI, 'floor'], {})").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync('node', [path.join(ROOT, 'relay', 'ticket.js'), 'list'])").length, 1);
  assert.strictEqual(syncTicketCalls("execFileSync('/bin/sh', ['-c', 'node \"$CLI\" create'])").length, 1);
  assert.strictEqual(syncTicketCalls("await execFileAsync('node', [CLI, 'floor'], {})").length, 0);
  assert.strictEqual(syncTicketCalls("execFileSync('git', ['-C', dir, 'status'])").length, 0);
  assert.strictEqual(syncTicketCalls("execFileSync('node', [hook, '--install'])").length, 0);
});

const found = fs.readdirSync(__dirname).filter((f) => /\.(c|m)?[jt]s$/.test(f) && f !== path.basename(__filename))
  .filter((f) => syncTicketCalls(fs.readFileSync(path.join(__dirname, f), 'utf8')).length > 0).sort();

test('no test file outside OFFENDERS runs ticket.js with execFileSync', () => {
  const fresh = found.filter((f) => !OFFENDERS.includes(f));
  assert.deepStrictEqual(fresh, [], 'Run ticket.js with async execFile (promisify it) in ' + fresh.join(', ') + ', so the test does not block its event loop. Do not add the file to OFFENDERS.');
});

test('every file in OFFENDERS still runs ticket.js with execFileSync', () => {
  const done = OFFENDERS.filter((f) => !found.includes(f));
  assert.deepStrictEqual(done, [], 'Remove ' + done.join(', ') + ' from OFFENDERS: it no longer blocks.');
});
