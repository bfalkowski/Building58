// A preload for bun test (ticket 2027). When TEST_CLOCK_SHIFT_DAYS is a number, the real clock reads that many days ahead:
// Date.now() and new Date() with no argument. A date a test builds (new Date(x), Date.UTC, Date.parse) is not moved, and a
// clock a test sets for itself is read as it set it: a Date it installs replaces Date after this runs, and when setSystemTime
// moves the system clock off the monotonic clock by more than 2 seconds, the shift stops until it is reset. So a test that fixes its own clock and still lets the code under
// test read the real one sees the two drift apart, and fails here when it passed on the real clock (relay/test-controls.ts).
const days = Number(process.env.TEST_CLOCK_SHIFT_DAYS);
if (process.env.TEST_CLOCK_SHIFT_DAYS && Number.isFinite(days) && days !== 0) {
  const shift = days * 86400000;
  const RealDate = Date;
  const realNow = RealDate.now.bind(RealDate);
  const start = realNow(), began = performance.now();
  const now = () => { const at = realNow(); return Math.abs(at - (start + performance.now() - began)) > 2000 ? at : at + shift; };
  const handler = {
    apply: (target) => new target(now()).toString(),
    construct: (target, args) => (args.length ? Reflect.construct(target, args) : new target(now())),
    get: (target, key) => (key === 'now' ? now : Reflect.get(target, key)),
  };
  /** @type {any} */ (globalThis).Date = new Proxy(RealDate, handler);
}
