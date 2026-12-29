// The rule for starting on a busy server, with no effects and no clock: refusalOf({ freeMb, load5, cores, minFreeMb, maxLoadPerCore }) gives
// null when a new session may start, else { check: 'memory' | 'load', idle }. Free memory under minFreeMb refuses (the idle line says
// "memory"); a 5 minute load above maxLoadPerCore times the cores refuses (the idle line says "load"). A limit of 0 is off, and a
// reading that is not a number is no reading, so it never refuses. Memory is checked first. itemOf(since, now) gives the Needs you
// line once a refusal has lasted LOAD_ITEM_MS (15 minutes), else null. relay/host-load.ts reads the machine.
const LOAD_ITEM_MS = 15 * 60 * 1000;
const num = (n) => typeof n === 'number' && Number.isFinite(n);

function refusalOf({ freeMb, load5, cores, minFreeMb, maxLoadPerCore }) {
  if (minFreeMb > 0 && num(freeMb) && freeMb < minFreeMb) {
    return { check: 'memory', idle: 'Not starting: the server has ' + Math.round(freeMb) + ' MB of free memory, under the limit of ' + minFreeMb + ' MB. Autopilot starts again when memory is free.' };
  }
  if (maxLoadPerCore > 0 && num(load5) && num(cores) && cores > 0 && load5 > maxLoadPerCore * cores) {
    return { check: 'load', idle: 'Not starting: the server load (5 minutes) is ' + load5.toFixed(1) + ' on ' + cores + ' cores, over the limit of ' + maxLoadPerCore + ' times the cores. Autopilot starts again when the load falls.' };
  }
  return null;
}

const itemOf = (refusal, since, now) => refusal && since && now - since >= LOAD_ITEM_MS
  ? { id: 'start-check|host-' + refusal.check, kind: 'start-check', line: refusal.idle.replace(/^Not starting: /, 'No new session has started for 15 minutes: ') }
  : null;

export { refusalOf, itemOf, LOAD_ITEM_MS };
