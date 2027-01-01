// Low-load mode (990): when pressure stays above this machine's own normal, the room eases off. The rules are in relay/low-load-plan.ts.
// look(room, now) is called by the room sample each minute with its memoryPressure and cpuPressure. It reads the live baseline of the
// machine key (relay/load-baseline.ts), steps the state, saves it in RELAY_LOW_LOAD_FILE (low-load.json in the state folder), says the
// change in #office (chat.announceAll) and keeps a mark for the Metrics page (load.lowLoad). While the mode is on:
//   hold()   is the idle line for Autopilot, which starts no new Dev (it checks it before it starts a ticket); a running session is never stopped.
//   pace()   is 2: config.every timers made with slow = true wait twice as long (GitHub pass, PR watch, mechanic, main CI, PM sort, manager's watch).
// While it is off, hold() is null and pace() is 1. The setting Low-load mode (lowLoad, on by default) turns the mode off at once.
// A restart keeps the state. It holds only, it never stops work, so it adds no rung to article 5: it is a hold inside Autopilot's start (level 5).
import * as state from './state.ts';
import * as files from './store.ts';
import * as chat from './chat.ts';
import * as config from './config.ts';
import { claim } from './lockfile.ts';
import * as plan from './low-load-plan.ts';

const FILE = state.file('low-load.json', 'RELAY_LOW_LOAD_FILE');
const MARKS_KEPT = 200;
const saved = (() => {
  const got = files.load(FILE, { state: plan.blank(), marks: [] }, files.isRecord) as any;
  return { state: plan.shape(got.state), marks: Array.isArray(got.marks) ? got.marks.filter((m) => m && typeof m.at === 'number') : [] };
})();
const ownsFile = claim(FILE);

function look(room, baselineView, now = Date.now()) {
  if (!ownsFile) return null;
  const base = baselineView && baselineView.current ? baselineView.current.baseline : null;
  const reading = plan.readingOf({ enabled: config.get('lowLoad'), room, baseline: base, others: baselineView && baselineView.others ? baselineView.others.length : 0 });
  const out = plan.step(saved.state, reading, now);
  const changed = JSON.stringify(plan.kept(out.state)) !== JSON.stringify(plan.kept(saved.state));
  saved.state = out.state;
  if (out.mark) saved.marks = saved.marks.concat(out.mark).slice(-MARKS_KEPT);
  if (changed || out.mark) files.saveAsync(FILE, saved, { compact: true }).catch((e) => console.error('Could not save low-load mode to ' + FILE + ': ' + e.message));
  if (out.said) { chat.announceAll(out.said); console.log(out.said); }
  return out;
}
const on = () => saved.state.on && config.get('lowLoad');
const hold = () => (on() ? plan.holdLine(saved.state) : null);
const pace = () => (on() ? 2 : 1);
const view = () => ({ on: on(), why: saved.state.why, marks: saved.marks });
config.setPace(pace);

export { look, on, hold, pace, view, FILE };
