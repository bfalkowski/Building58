// A clock (relay/clock.ts) that only moves when a test says so. advance(ms) moves time forward and runs each
// timer that falls due on the way, in order of its due time, with now() set to that time while it runs.
import type { Clock, Timer } from '../clock.ts';

type Entry = { fn: () => void, at: number, every: number, seq: number };

function fakeClock(start = 1_000_000_000_000) {
  let time = start, seq = 0;
  const timers = new Map<Timer, Entry>();
  const add = (fn: () => void, ms: number, every: number) => {
    const timer: Timer = { unref: () => timer };
    timers.set(timer, { fn, at: time + Math.max(0, ms), every, seq: seq++ });
    return timer;
  };
  const clock: Clock = {
    now: () => time,
    setTimeout: (fn, ms) => add(fn, ms, 0),
    setInterval: (fn, ms) => add(fn, ms, Math.max(1, ms)),
    clear: (timer) => { timers.delete(timer); },
  };
  function advance(ms: number) {
    const end = time + ms;
    for (;;) {
      let next: [Timer, Entry] | null = null;
      for (const pair of timers) if (pair[1].at <= end && (!next || pair[1].at < next[1].at || (pair[1].at === next[1].at && pair[1].seq < next[1].seq))) next = pair;
      if (!next) break;
      const [timer, entry] = next;
      time = entry.at;
      if (entry.every) { entry.at += entry.every; entry.seq = seq++; } else timers.delete(timer);
      entry.fn();
    }
    time = end;
  }
  return Object.assign(clock, { advance, pending: () => timers.size });
}

export { fakeClock };
