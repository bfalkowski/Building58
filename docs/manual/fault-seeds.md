# Run the fault harness on a seed

The fault harness (`relay/test/fault-room.ts`) runs a fake room with faults placed by a seed, and checks that each open task and approved Ready ticket moves or is named in one push to the person within 30 minutes. Faults the known-gaps file (`relay/test/fault-gaps.json`) lists do not fail a seed.

- **One seed by hand.** `bun relay/fault-seeds.ts --seed 7`. A seed that breaks the invariant prints `FAILED seed 7:` with its faults, their minutes and the item that waited, and exits 1.
- **A range or a list.** `bun relay/fault-seeds.ts --seeds 1-200` or `--seeds 1,5,9-11`. At most 5000 seeds. A bad list exits 2.
- **Add `--json`** for one line, `{ seeds, failed: [{ seed, text }] }`.
- **In CI.** The `fault seeds` step of the `lint and bun run test` job runs seeds 1 to 200, about a second, and fails on a broken invariant. `bun run test` also runs 20 seeds (`FAULT_SEEDS` changes the number).
- **Nightly.** `.github/workflows/fault-nightly.yml` runs seeds 1000 to 2999 on main and files one issue, `Fault seed N breaks the invariant`, for each new failing seed (at most 5 a night, none twice).
