// The files a command of the repo writes, with the command for each (the push hold, relay/push-hold.ts, allows a
// commit that changes only these after a merge of main). bun.lock is not one: a person's choice of package
// writes it. tsc-baseline.json counts only when no count goes up (loweredOnly); a hand edit that raises a
// count is refused. Whether a file equals what its command writes is not checked: that costs a run in the hook.
const GENERATED = {
  'docs/openapi.json': { command: 'bun run openapi' },
  'tsc-baseline.json': { command: 'bun relay/typecheck.ts --lower', loweredOnly: true },
};

function loweredOnly(before, after) {
  let a, b;
  try { a = JSON.parse(before); b = JSON.parse(after); } catch (e) { return false; }
  const walk = (x, y) => {
    if (typeof y === 'number') return typeof x === 'number' && y <= x;
    if (y && typeof y === 'object') return !!x && typeof x === 'object' && Object.keys(y).every((k) => walk(x[k], y[k]));
    return y === x;
  };
  return walk(a, b);
}

export { GENERATED, loweredOnly };
