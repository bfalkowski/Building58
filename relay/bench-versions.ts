// When to run the reviewer bench again. The bench (the b58-review-bench skill and its answer key) lives outside every repo, so the relay
// keeps only a record of the model and Claude Code version the last bench run used, and says on Needs you when the reviewers now run on
// another model or another Claude Code. A reviewer's model is the Reviewers: model setting, or "default" while it is empty.
//
//   nowOf() -> { model, claude }, the model reviewers start with and the Claude Code version (relay/claude-version.ts), claude null until read
//   lastRun() -> { model, claude, at, result } of the last recorded bench run, or null before the first
//   dueOf(last, now) -> { was: { model, claude }, now: { model, claude } } when either differs, else null. No item before a first run
//     is recorded, since there is no old version to name, and none while the Claude Code version is not yet read.
//   record({ model, claude, result }, at) -> saves a bench run as the last one. relay/bench-record.ts runs it, from the line on Needs you.
//
// The record is bench-runs.json in the state folder (RELAY_BENCH_RUNS_FILE). The relay reads it each time Needs you is built, so a run
// recorded by relay/bench-record.ts clears the item with no restart.
import * as state from './state.ts';
import * as files from './store.ts';
import * as config from './config.ts';
import * as claudeVersion from './claude-version.ts';
import { oneLine } from './clean.ts';

const FILE = () => state.file('bench-runs.json', 'RELAY_BENCH_RUNS_FILE');
const WORD = /^[A-Za-z0-9._\-[\]]{1,64}$/;

function nowOf() {
  const c = claudeVersion.current();
  return { model: String(config.get('reviewerModel') || '') || 'default', claude: c ? c.version : null };
}
function lastRun() {
  const r: any = files.load(FILE(), {}, files.isRecord);
  return typeof r.model === 'string' && typeof r.claude === 'string' && Number.isFinite(r.at) ? { model: r.model, claude: r.claude, at: r.at, result: typeof r.result === 'string' ? r.result : '' } : null;
}
function dueOf(last, now) {
  if (!last || !now || !now.claude) return null;
  return last.model === now.model && last.claude === now.claude ? null : { was: { model: last.model, claude: last.claude }, now: { model: now.model, claude: now.claude } };
}
function record(run, at) {
  if (!run || !WORD.test(String(run.model)) || !WORD.test(String(run.claude))) throw new Error('A bench run needs a model and a Claude Code version of letters, digits, dots and dashes.');
  const out = { model: String(run.model), claude: String(run.claude), at, result: oneLine(run.result, 500) };
  files.save(FILE(), out);
  return out;
}
const due = () => dueOf(lastRun(), nowOf());

export { nowOf, lastRun, dueOf, record, due, FILE };
