# Archived Exhibit results from before v0.3.1

**Do not use these results for analysis of Exhibit v0.3 or later.**

This branch is an archive. It holds the 818 results that the nightly Exhibit run stored for this repo
before it moved to Exhibit v0.3.1. The results are in [prs/](prs/), one file for each PR and head commit,
at `prs/<PR number>/<head commit>.json`. No result file was changed.

## Why they are not valid for v0.3 or later

| Exhibit version | Results | PRs | First result (UTC) | Last result (UTC) |
| --- | --- | --- | --- | --- |
| 0.1.0 | 334 | 317 | 2026-11-25 | 2026-12-09 |
| 0.2.0 | 454 | 429 | 2026-12-10 | 2026-12-29 |
| 0.3.0 | 30 | 30 | 2026-12-30 | 2026-12-30 |

- The 788 results from v0.1.0 and v0.2.0 have no check for removed or skipped tests (`tests-kept`).
- None of the 818 results has mutation testing, so none says whether the tests notice a change to the code.
- The 30 results from v0.3.0 are archived too. They were made before v0.3.1 and before the mutation rule.
  Do not mix them with later results.

So a verdict here does not mean the same thing as a verdict from v0.3.1 or later. A count that puts the two
together is wrong.

## Where they came from

- Source: branch `exhibit-data`, commit `c36a8a01e6ace6eda601225c58ec66d66039925f`. This branch starts at that
  commit, so it keeps the full history.
- Archived on 2026-12-30.
- Current results: branch [`exhibit-data`](https://github.com/bfalkowski/Building58/tree/exhibit-data).
