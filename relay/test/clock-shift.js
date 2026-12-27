// A preload for bun test (ticket 2027). When TEST_CLOCK_SHIFT_DAYS is a number, the real clock reads that many days ahead:
// Date.now() and new Date() with no argument. A date a test builds (new Date(x), Date.UTC, Date.parse) is not moved, and a
// clock a test sets for itself replaces Date after this runs. So a test that fixes its own clock and still lets the code under
// test read the real one sees the two drift apart, and fails here when it passed on the real clock (relay/test-controls.ts).
const days = Number(process.env.TEST_CLOCK_SHIFT_DAYS);
if (process.env.TEST_CLOCK_SHIFT_DAYS && Number.isFinite(days) && days !== 0) {
  const shift = days * 86400000;
  const RealDate = Date;
  const real = RealDate.now.bind(RealDate);
  const handler = {
    apply: (target) => new target(real() + shift).toString(),
    construct: (target, args) => (args.length ? Reflect.construct(target, args) : new target(real() + shift)),
    get: (target, key) => (key === 'now' ? () => real() + shift : Reflect.get(target, key)),
  };
  /** @type {any} */ (globalThis).Date = new Proxy(RealDate, handler);
}
