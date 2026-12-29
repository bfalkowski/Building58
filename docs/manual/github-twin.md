# The GitHub twin

A small stand-in for `gh` that a hidden scenario (ticket 1359) can run against, so it can drive a
pull request, its checks and its comments without touching the real repo. It lives in
`relay/test/github-twin.ts`. Set `GH_CMD` to it and `GITHUB_TWIN_DIR` to a folder. A test seeds the
PRs with `seed()` and reads one back with `prOf()` (`relay/test/github-twin-state.ts`). It started
from what the first scenario run needs: the score comment on a PR (`relay/acceptance-run.ts`).

## What it copies

| Call | Answer |
| --- | --- |
| `gh config get -h github.com user` | the twin's login |
| `gh pr view <link or number> --json ...` | those fields of the seeded PR; a PR not seeded fails as gh does |
| `gh pr list [--head b] [--state s] --json ...` | the seeded PRs that match |
| `gh pr comment <link> --body-file -` | keeps the comment and prints its link |
| `gh pr edit <link> --add-label x --remove-label y` | changes the PR's labels |
| `gh api repos/o/r/issues/N/comments` (a read) | the PR's comments |

The `--json` fields it knows: number, title, state, url, body, headRefName, baseRefName, labels,
comments, statusCheckRollup, mergedAt, isDraft.

## What it does not copy

Every other call exits 2 with `github twin: not copied: <the call>` and changes nothing, so a
scenario never passes on a call the twin only pretends to answer. That includes a merge (the level 5
merge is out of scope), creating a PR, reviews and review threads, GraphQL, runs and logs, a write
through `gh api`, the merge queue, rate limits and ETags, and any other `--json` field. The older
`fake-gh.ts` still answers the relay's own tests, and still answers some of these; the twin does not.
