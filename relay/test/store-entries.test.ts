// Each state file of a store is checked inside as well as at the top (relay/store.ts: isRecordOfRecords, isRecordOfLists, or a check of the
// store's own). A file with a null entry, or an entry missing the part the store reads, is set aside as <file>.unreadable-<time> when the
// relay starts, and the store starts empty, so it cannot crash a later request. A file with good entries loads as it is.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const relay = path.join(import.meta.dirname, '..');

type Row = { module: string, env: string, bad: string[], good: string };
const rows: Row[] = [
  { module: 'chat', env: 'RELAY_CHAT_FILE', bad: ['{"p":null}', '{"p":{}}'], good: '{"p":{"rooms":[],"prs":{}}}' },
  { module: 'ready', env: 'RELAY_READY_FILE', bad: ['{"p":null}', '{"p":{"u":null}}'], good: '{"p":{"u":{"head":"a"}}}' },
  { module: 'security', env: 'RELAY_SECURITY_FILE', bad: ['{"p":null}'], good: '{"p":{"reports":[]}}' },
  { module: 'jams', env: 'RELAY_JAMS_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'workflow-push', env: 'RELAY_WORKFLOW_PUSHES_FILE', bad: ['{"p":null}', '{"p":{"id":null}}'], good: '{"p":{"id":{}}}' },
  { module: 'ticket-history', env: 'RELAY_TICKET_HISTORY_FILE', bad: ['{"p":null}', '{"p":{}}'], good: '{"p":{"tickets":{},"names":{}}}' },
  { module: 'session-prs', env: 'RELAY_SESSION_PRS_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'autopilot', env: 'RELAY_AUTOPILOT_FILE', bad: ['{"p":null}', '{"p":{}}'], good: '{"p":{"prs":{}}}' },
  { module: 'manager-retro', env: 'RELAY_MANAGER_RETRO_FILE', bad: ['{"p":null}'], good: '{"p":{}}' },
  { module: 'tasks', env: 'RELAY_TASKS_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'checkouts', env: 'RELAY_CHECKOUTS_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'coo', env: 'RELAY_COO_FILE', bad: ['{"p":null}'], good: '{"p":{}}' },
  { module: 'delivery', env: 'RELAY_DELIVERIES_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'manager-watch', env: 'RELAY_MANAGER_WATCH_FILE', bad: ['{"p":null}'], good: '{"p":{}}' },
  { module: 'flake', env: 'RELAY_FLAKE_FILE', bad: ['{"1":null}'], good: '{"1":{"head":"a"}}' },
  { module: 'reviews', env: 'RELAY_REVIEWS_FILE', bad: ['{"p":null}', '{"p":{}}'], good: '{"p":{"prs":{}}}' },
  { module: 'pr-watch', env: 'RELAY_PR_WATCH_FILE', bad: ['{"p":null}', '{"p":{}}'], good: '{"p":{"prs":{}}}' },
  { module: 'manager-jams', env: 'RELAY_MANAGER_JAMS_FILE', bad: ['{"p":null}'], good: '{"p":{}}' },
  { module: 'needs-dismissed', env: 'RELAY_NEEDS_DISMISSED_FILE', bad: ['{"p":null}'], good: '{"p":{"id":"cause"}}' },
  { module: 'main-red', env: 'RELAY_MAIN_RED_FILE', bad: ['{"k":null}'], good: '{"k":{"channel":"p"}}' },
  { module: 'rollback-ticket', env: 'RELAY_ROLLBACK_TICKETS_FILE', bad: ['{"k":null}'], good: '{"k":{"channel":"p"}}' },
  { module: 'moves-outcome', env: 'RELAY_MOVES_OUTCOME_FILE', bad: ['{}', '{"posted":{"p":null}}', '{"posted":{},"results":{"p":null}}'], good: '{"posted":{},"results":{}}' },
  { module: 'incidents', env: 'RELAY_INCIDENTS_FILE', bad: ['{"p":[null]}', '{"p":{}}'], good: '{"p":[]}' },
  { module: 'ticket-stores/local', env: 'RELAY_TICKETS_FILE', bad: ['{"p":null}', '{"p":{"next":1}}', '{"p":{"tickets":[]}}', '{"p":{"next":1,"tickets":[null]}}'], good: '{"p":{"next":2,"tickets":[]}}' },
];

async function asideAfterLoading(row: Row, text: string) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-entries-')));
  try {
    const file = path.join(dir, 'state.json');
    fs.writeFileSync(file, text);
    const code = 'const m = await import(' + JSON.stringify(path.join(relay, row.module + '.ts')) + '); if (typeof m.open === "function" && ' + JSON.stringify(row.module) + '.startsWith("ticket-stores")) m.open({ file: ' + JSON.stringify(file) + ' });';
    await run('bun', ['-e', code], { env: { ...process.env, [row.env]: file, RELAY_STATE_DIR: dir }, timeout: 60000 });
    return fs.readdirSync(dir).filter((f) => f.startsWith('state.json.unreadable-'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

for (const row of rows) {
  test(row.module + ': a file with a bad entry is set aside, a file with good entries is kept', async () => {
    for (const bad of row.bad) assert.strictEqual((await asideAfterLoading(row, bad)).length, 1, bad + ' is set aside');
    assert.deepStrictEqual(await asideAfterLoading(row, row.good), [], row.good + ' is kept');
  });
}
