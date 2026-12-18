// The clock a piece of relay code with a hold, a wait, a retry or a timeout reads, so a test can move time by
// hand and not sleep. A clock is { now, setTimeout, setInterval, clear }. realClock is the default: the
// system time and the system timers. The fake one for tests is relay/test/fake-clock.ts. Code that takes a
// clock reads its time with clock.now() and starts its timers with clock.setTimeout and clock.setInterval, and
// a timer from either is stopped with clock.clear.
type Timer = { unref: () => unknown };

const realClock = {
  now: (): number => Date.now(),
  setTimeout: (fn: () => void, ms: number): Timer => setTimeout(fn, ms),
  setInterval: (fn: () => void, ms: number): Timer => setInterval(fn, ms),
  clear: (timer: Timer): void => { clearTimeout(timer as ReturnType<typeof setTimeout>); },
};
type Clock = typeof realClock;

export { realClock };
export type { Clock, Timer };
