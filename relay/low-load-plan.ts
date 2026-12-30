// The rules of low-load mode (990), with no effects and no clock. relay/low-load.ts reads the machine and keeps the state.
//   readingOf({ enabled, room, baseline, others })   what one look at the room sample says, as { unknown: reason } or
//                                                  { above, line } (line names the values with their normal top tenth and median). room is the sample's memoryPressure and cpuPressure (shares 0 to 1,
//                                                  or null where the machine gives none). baseline is the live baseline of this machine's key
//                                                  (relay/load-baseline-plan.ts). A value counts as above when it is over the baseline's top
//                                                  tenth for that value. The reading is unknown, never above, while the setting is off, while there is
//                                                  no baseline or it is still learning (a changed machine key starts a new baseline, so
//                                                  others says so), or while the machine gives no pressure at all.
//   step(state, reading, now)                      { state, said, mark }. A look comes each minute. After a gap of more than GAP_MS (3 minutes) between two
//                                                  looks, and on the first look after a start, the two counts begin again, so a restart or a missing
//                                                  reading never joins old minutes to new ones (the mode itself is kept). The mode turns on once the reading has been above for ON_MS
//                                                  (5 minutes) in a row, and off once it has been inside the normal range for OFF_MS (10 minutes)
//                                                  in a row. An unknown reading turns it off at once, with the reason, and never turns it on. said is
//                                                  the one line for #office when the mode changed, and mark is { at, on, why } for the Metrics page.
const ON_MS = 5 * 60 * 1000;
const OFF_MS = 10 * 60 * 1000;
const GAP_MS = 3 * 60 * 1000;
const PRESSURES = [['memoryPressure', 'memory pressure'], ['cpuPressure', 'CPU pressure']];
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const pct = (v) => (Math.round(v * 1000) / 10) + '%';

const blank = () => ({ on: false, aboveSince: null, insideSince: null, lastAt: null, why: 'Not looked at yet.' });
function shape(x) {
  const s = x && typeof x === 'object' ? x : {};
  const at = (v) => (num(v) ? v : null);
  return { on: s.on === true, aboveSince: at(s.aboveSince), insideSince: at(s.insideSince), lastAt: null, why: typeof s.why === 'string' ? s.why : blank().why };
}
function readingOf({ enabled, room, baseline, others }) {
  if (!enabled) return { unknown: 'The setting Low-load mode is off.' };
  if (!baseline) return { unknown: 'This machine has no baseline yet, so there is no normal range to compare with.' };
  if (baseline.state !== 'ready') {
    const days = ' (' + baseline.days + ' of ' + baseline.needsDays + ' days)';
    return { unknown: (others && others > 0 ? 'The machine key changed, and the new baseline is still learning' : 'The baseline of this machine is still learning') + days + '. The mode never acts on a guess.' };
  }
  const seen = PRESSURES.filter(([name]) => num(room && room[name]) && num(baseline.top && baseline.top[name]));
  if (!seen.length) return { unknown: 'This machine gives no pressure reading, so there is no way to tell.' };
  const over = seen.filter(([name]) => room[name] > baseline.top[name]);
  const show = (list) => list.map(([name, label]) => label + ' ' + pct(room[name]) + ' (normal top tenth ' + pct(baseline.top[name]) + ', median ' + pct(baseline.median[name]) + ')').join(', ');
  return { above: over.length > 0, line: show(over.length ? over : seen) };
}
const kept = (s) => ({ on: s.on, aboveSince: s.aboveSince, insideSince: s.insideSince });
function step(was, reading, now) {
  const gap = was.lastAt === null || now - was.lastAt > GAP_MS || now < was.lastAt;
  const state = gap ? { ...was, aboveSince: null, insideSince: null } : was;
  const next = { ...state, lastAt: now };
  if (reading.unknown) {
    next.aboveSince = null;
    next.insideSince = null;
    next.why = reading.unknown;
    if (!state.on) return { state: next, said: null, mark: null };
    next.on = false;
    const said = 'Low-load mode is off: ' + reading.unknown;
    return { state: next, said, mark: { at: now, on: false, why: reading.unknown } };
  }
  if (reading.above) {
    next.insideSince = null;
    if (next.aboveSince === null) next.aboveSince = now;
    if (!state.on && now - next.aboveSince >= ON_MS) {
      next.on = true;
      next.why = 'Over the normal top tenth for ' + Math.round(ON_MS / 60000) + ' minutes: ' + reading.line + '.';
      return { state: next, said: 'Low-load mode is on. ' + next.why + ' Autopilot starts no new Dev, and the relay\'s slow timers run at half rate. Work that is running goes on.', mark: { at: now, on: true, why: next.why } };
    }
    if (!state.on) next.why = 'Over the normal top tenth since ' + new Date(next.aboveSince).toISOString().slice(11, 16) + ' UTC: ' + reading.line + '.';
    return { state: next, said: null, mark: null };
  }
  next.aboveSince = null;
  if (!state.on) { next.why = 'Inside the normal range: ' + reading.line + '.'; next.insideSince = null; return { state: next, said: null, mark: null }; }
  if (next.insideSince === null) next.insideSince = now;
  if (now - next.insideSince >= OFF_MS) {
    next.on = false;
    next.insideSince = null;
    next.why = 'Back inside the normal range for ' + Math.round(OFF_MS / 60000) + ' minutes: ' + reading.line + '.';
    return { state: next, said: 'Low-load mode is off. ' + next.why + ' Autopilot starts Devs again, and the slow timers run at full rate.', mark: { at: now, on: false, why: next.why } };
  }
  return { state: next, said: null, mark: null };
}
const holdLine = (state) => state.on ? 'Not starting: low-load mode is on. ' + state.why + ' Autopilot starts again when the pressure has been back inside the normal range for ' + Math.round(OFF_MS / 60000) + ' minutes.' : null;

export { ON_MS, OFF_MS, GAP_MS, kept, blank, shape, readingOf, step, holdLine };
