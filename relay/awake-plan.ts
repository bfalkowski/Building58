// What keeps the computer awake and which sessions a sleep cut off, decided from data (relay/awake.ts does
// the work). Plain functions with no side effects, so the tests give each decision a fake room.
//
//   holds({ keepAwake, autopilotOn, tasks: [{ state, running }] }) -> boolean
//     The hold is on while the switch is on and the room has work: Autopilot on, or a task in a working
//     state whose worker session runs.
//   woke(lastLook, now, gapMs) -> boolean: the clock jumped by more than gapMs, so the computer slept.
//   toolFor(platform, named) -> the tool the hold runs: the named one, else caffeinate on a Mac, else null.
//   cutBySleep({ exited, stopped, state, round, screen }, before) -> boolean
//     The session is idle and its screen shows more sleep messages than it did before the wake, one of them
//     in the last LAST characters.
//   countOf(screen) -> how many sleep messages the screen shows.
const WORKING = ['building', 'changes_requested', 'in_review', 'queued'];
const SLEPT = 'wenttosleepmid-response';
const LAST = 1500;

const holds = (room) => !!room.keepAwake && (!!room.autopilotOn || room.tasks.some((t) => WORKING.includes(t.state) && t.running));
const woke = (lastLook, now, gapMs) => now - lastLook > gapMs;
const toolFor = (platform, named) => named || (platform === 'darwin' ? 'caffeinate' : null);
const countOf = (screen) => screen.split(SLEPT).length - 1;
function cutBySleep(t, before) {
  if (!t || t.exited || t.stopped || t.state === 'waiting' || t.state === 'working' || t.round) return false;
  return countOf(t.screen) > (before || 0) && t.screen.slice(-LAST).includes(SLEPT);
}

export { holds, woke, toolFor, cutBySleep, countOf, WORKING, SLEPT, LAST };
