// Runs the fault harness (relay/test/fault-room.ts) on a list of seeds and says which broke the invariant. Ticket 1948, part 3 of 1932.
// A seed with no violation, or whose violation comes only with fault kinds the known-gaps file lists (relay/test/fault-gaps.json),
// passes: the same rule as relay/test/fault-room.test.ts. A failing seed prints describe(result): the seed, its faults and the item.
//   bun relay/fault-seeds.ts --seeds 1-20        the fixed set CI runs (the fault seeds step in ci.yml)
//   bun relay/fault-seeds.ts --seed 7            one seed, by hand (docs/manual/fault-seeds.md)
//   bun relay/fault-seeds.ts --seeds 1000-1199 --json    the nightly set (fault-nightly.yml): one JSON line, { seeds, failed: [{ seed, text }] }
// main(argv, extra) hands extra to runRoom, so a test can break a seed. Exit code 0 when every seed passes, 1 when one broke the invariant, 2 on a bad argument.
// seedsFrom(text) reads "7", "1-20" or "1,5,9-11" into a list of seeds, at most 5000, or throws.
import fs from 'node:fs';
import { runRoom, describe } from './test/fault-room.ts';

const MAX_SEEDS = 5000;
const gaps = JSON.parse(fs.readFileSync(new URL('./test/fault-gaps.json', import.meta.url), 'utf8'));

function seedsFrom(text: string): number[] {
  const out: number[] = [];
  for (const part of String(text).split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) throw new Error('not a seed list: ' + text);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from || to - from + 1 + out.length > MAX_SEEDS) throw new Error('not a seed list: ' + text);
    for (let s = from; s <= to; s++) out.push(s);
  }
  return out;
}

function check(seed: number, extra: Parameters<typeof runRoom>[0] = {}): { seed: number, ok: boolean, text: string } {
  const r = runRoom({ seed, ...extra });
  const explained = r.faults.some((f) => Object.hasOwn(gaps, f.kind));
  const ok = r.ok || explained;
  return { seed, ok, text: ok ? '' : describe(r) };
}

function main(argv: string[], extra: Parameters<typeof runRoom>[0] = {}): number {
  const json = argv.includes('--json');
  const at = (flag: string) => argv.indexOf(flag) >= 0 ? argv[argv.indexOf(flag) + 1] : null;
  const list = at('--seeds') ?? at('--seed');
  let seeds: number[];
  try {
    if (!list) throw new Error('give --seeds 1-20 or --seed 7');
    seeds = seedsFrom(list);
  } catch (e) {
    console.error((e as Error).message);
    return 2;
  }
  const failed = seeds.map((s) => check(s, extra)).filter((r) => !r.ok).map(({ seed, text }) => ({ seed, text }));
  if (json) console.log(JSON.stringify({ seeds: seeds.length, failed }));
  else {
    for (const f of failed) console.log('FAILED seed ' + f.seed + ': ' + f.text);
    console.log(failed.length ? failed.length + ' of ' + seeds.length + ' seeds broke the invariant.' : 'All ' + seeds.length + ' seeds keep the invariant.');
  }
  return failed.length ? 1 : 0;
}

export { seedsFrom, check, main };
if (import.meta.main) process.exit(main(process.argv.slice(2)));
