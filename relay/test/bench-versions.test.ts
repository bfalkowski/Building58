// The reviewer bench's version record (relay/bench-versions.ts), its line in Needs you (relay/needs-you-plan.ts) and the command that records a run (relay/bench-record.ts).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, bun, until } from './helpers.ts';
import { dueOf } from '../bench-versions.ts';
import { listOf } from '../needs-you-plan.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const run = (model, claude) => ({ model, claude });

test('a changed model or Claude Code version is due, the same one is not, and with no run recorded nothing is', () => {
  assert.deepStrictEqual(dueOf(run('sonnet', '2.1.330'), run('opus', '2.1.330')), { was: run('sonnet', '2.1.330'), now: run('opus', '2.1.330') });
  assert.deepStrictEqual(dueOf(run('sonnet', '2.1.330'), run('sonnet', '2.1.331')), { was: run('sonnet', '2.1.330'), now: run('sonnet', '2.1.331') });
  assert.strictEqual(dueOf(run('sonnet', '2.1.330'), run('sonnet', '2.1.330')), null);
  assert.strictEqual(dueOf(null, run('sonnet', '2.1.330')), null, 'no old version to name');
  assert.strictEqual(dueOf(run('sonnet', '2.1.330'), run('opus', null)), null, 'the Claude Code version is not read yet');
});

test('one Needs you item names the old and the new model and version, and the command to record the run', () => {
  const items = listOf({ seats: [], tasks: [], bench: { was: run('sonnet', '2.1.330'), now: run('opus', '2.1.331') } });
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].kind, 'bench');
  assert.match(items[0].line, /last run used model sonnet on Claude Code 2\.1\.330, and reviewers now run on model opus on Claude Code 2\.1\.331\./);
  assert.match(items[0].line, /bun relay\/bench-record\.ts --model opus --claude 2\.1\.331 /);
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], bench: null }), []);
  assert.deepStrictEqual(listOf({ seats: [], tasks: [], bench: { was: run('', '1'), now: run('a', '1') } }), []);
});

test('in a room, changing the reviewers\' model puts the item on Needs you, and recording the bench run takes it off', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-bench-'));
  const claude = path.join(dir, 'claude.sh');
  fs.writeFileSync(claude, '#!/bin/sh\necho "2.1.330 (Claude Code)"\n', { mode: 0o755 });
  const file = path.join(dir, 'bench-runs.json');
  const R = await relay({ CLAUDE_CMD: claude, RELAY_BENCH_RUNS_FILE: file });
  t.after(async () => { await R.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const items = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'bench');
  const record = (model) => spawnSync(bun(), ['relay/bench-record.ts', '--model', model, '--claude', '2.1.330', '--result', 'v1 held-out catch 80%'], { cwd: ROOT, env: { ...process.env, RELAY_BENCH_RUNS_FILE: file }, encoding: 'utf8' });
  assert.strictEqual(record('default').status, 0);
  assert.strictEqual((await R.call('POST', '/settings', { values: { reviewerModel: 'opus' } })).status, 200);
  const due = await until(async () => { const i = await items(); return i.length ? i : null; }, 'the bench item, once the Claude Code version is read');
  assert.strictEqual(due.length, 1);
  assert.match(due[0].line, /last run used model default on Claude Code 2\.1\.330, and reviewers now run on model opus on Claude Code 2\.1\.330\./);
  assert.strictEqual(record('opus').status, 0);
  assert.deepStrictEqual(await items(), []);
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).result, 'v1 held-out catch 80%');
  assert.notStrictEqual(spawnSync(bun(), ['relay/bench-record.ts', '--model', 'a b'], { cwd: ROOT, env: { ...process.env, RELAY_BENCH_RUNS_FILE: file }, encoding: 'utf8' }).status, 0, 'a bad run is refused');
  assert.strictEqual(JSON.parse(fs.readFileSync(file, 'utf8')).model, 'opus', 'a refused run leaves the record as it was');
});
