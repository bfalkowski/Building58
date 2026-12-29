// Keeps the machine key and the learned baseline of each load value (989, part 2). The rules are in relay/load-baseline-plan.ts.
// machineOf(cpus, limit) is the key's input for this machine: host name, the room's CPU count, the memory limit in bytes, and whether
// the room runs in a container (/.dockerenv, /run/.containerenv or a Kubernetes service host). The metrics sample stores the key's id
// in each room row. note(rows, desks, machine, now) follows the key, saves the state in RELAY_LOAD_BASELINE_FILE (load-baseline.json in
// the state folder) when it changed, and says one line in #office when the key changed. view(rows, desks) is the answer for the
// Metrics page (part 3) and for low-load mode (990).
import fs from 'fs';
import os from 'os';
import * as state from './state.ts';
import * as files from './store.ts';
import * as chat from './chat.ts';
import { claim } from './lockfile.ts';
import * as plan from './load-baseline-plan.ts';

const FILE = state.file('load-baseline.json', 'RELAY_LOAD_BASELINE_FILE');
const saved = plan.shape(files.load(FILE, plan.blank(), files.isRecord));
const ownsFile = claim(FILE);

function machineOf(cpus, limit) {
  const container = fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv') || !!process.env.KUBERNETES_SERVICE_HOST;
  return plan.keyOf({ host: os.hostname(), cpus, limit, container });
}
function note(rows, desks, machine, now) {
  if (!ownsFile) return null;
  const before = saved.current;
  const said = plan.follow(saved, machine, now, rows, plan.workingAts(desks));
  if (saved.current !== before) {
    files.saveAsync(FILE, saved, { compact: true }).catch((e) => console.error('Could not save the load baseline to ' + FILE + ': ' + e.message));
  }
  if (said) chat.announceAll(said);
  return said;
}
const view = (rows, desks) => plan.view(saved, rows, plan.workingAts(desks));

export { machineOf, note, view, FILE };
