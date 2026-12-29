// The acceptance scenarios the person writes (article 4, the hidden checks), and the runs against them.
// They live in the state folder, outside every checkout, under acceptance/:
//   scenarios/<id>.json            what the person wrote (relay/acceptance-plan.ts says the form)
//   runs/<pr>/<id>/status.json     one file per scenario and PR: success, partial_success or fail, the score,
//                                  the bar, each gate with what the runner saw, and when
// A Dev's and a reviewer's settings deny Read, Edit and Write of the whole acceptance folder (relay/seat-folder.ts,
// denied()), so the session that builds a change cannot read what will check it. As with the other walls,
// Bash gets past a deny rule, so this stops a mistake, not a session that means to read it.
// check() judges a run without keeping it, keep() writes the status, and record() does both.
// acceptance-run.ts starts one scenario by hand in its own session and posts its score on the PR (ticket 1359 part 2).
// record() checks the run against the scenario, works out the status itself, and writes status.json whole or not at all.
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';
import { scenarioOf, judge, ID } from './acceptance-plan.ts';

const root = () => path.join(state.dir(), 'acceptance');
const scenarioFile = (id) => path.join(root(), 'scenarios', id + '.json');
const statusFile = (pr, id) => path.join(root(), 'runs', String(pr), id, 'status.json');

function prOf(pr) {
  const n = Number(pr);
  if (!Number.isInteger(n) || n < 1) throw new Error('A PR is a whole number from 1.');
  return n;
}
function idOf(id) {
  if (!ID.test(String(id))) throw new Error('A scenario id is lower case letters, digits and dashes, up to 64.');
  return String(id);
}

function saveScenario(raw) {
  const scenario = scenarioOf(raw);
  files.save(scenarioFile(scenario.id), scenario);
  return scenario;
}

function loadScenario(id) {
  const file = scenarioFile(idOf(id));
  if (!fs.existsSync(file)) return null;
  return scenarioOf(files.load(file, null, files.isRecord));
}

function scenarios() {
  let names = [];
  try { names = fs.readdirSync(path.join(root(), 'scenarios')); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const found = [];
  for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
    try { const s = loadScenario(n.slice(0, -5)); if (s) found.push(s); } catch (e) { console.error('Skipped the scenario file ' + n + ': ' + e.message); }
  }
  return found;
}

function check(id, pr, run, now = Date.now()) {
  const scenario = loadScenario(id);
  if (!scenario) throw new Error('No scenario ' + id + '.');
  return judge(scenario, run, prOf(pr), new Date(now).toISOString());
}

function keep(status) {
  files.save(statusFile(status.pr, status.scenario), status);
  return status;
}

function record(id, pr, run, now = Date.now()) {
  return keep(check(id, pr, run, now));
}

function status(id, pr) {
  return files.load(statusFile(prOf(pr), idOf(id)), null, files.isRecord);
}

function denied() {
  let real = state.dir();
  try { real = fs.realpathSync(real); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return [...new Set([root(), path.join(real, 'acceptance')])];
}

export { saveScenario, loadScenario, scenarios, check, keep, record, status, denied, root };
