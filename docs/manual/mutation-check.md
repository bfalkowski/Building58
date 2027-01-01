# The mutation check

A test is only fair if it can fail. `relay/mutation.ts` (ticket 1413) makes small wrong versions of each plan module (`relay/*-plan.ts`), such as `>` for `>=` or a line removed, and runs the module's tests on each. A wrong version no test fails on survived: no row guards that line. A module's score is the wrong versions caught over those made, and `mutation-baseline.json` keeps it.

- **By hand.** `bun relay/mutation.ts relay/ready-plan.ts --survivors` scores one module and prints each survivor with its line. `bun run mutation` scores them all. `--update` writes the scores and refuses to write a lower one.
- **In CI.** The `mutation check` step runs `bun relay/mutation-changed.ts "$BASE"`. It runs only on the plan modules the pull request changed, or whose test file it changed. A pull request that changes none runs nothing. A score that went down against the baseline fails the step, and the failure names each survivor: `survived line 12: ">" to ">="`. Fix it by adding the assertion that fails for that wrong version. A score that went up is kept with `--update`.
- **A new plan module** is not in the baseline, so the step fails on a pull request that adds one until `bun relay/mutation.ts --update` has put its score in `mutation-baseline.json`.
- **In Metrics.** The Health floor card "Mutation score of the plan modules" shows each module's score from `mutation-baseline.json`, lowest first. `RELAY_MUTATION_BASELINE` names another file (the tests use it).
- **The workflow step** is in `.github/workflows/ci.yml` in the `pipeline` job, after `type check`:

```yaml
      - name: mutation check
        if: github.event_name == 'pull_request' && needs.changes.outputs.docs != 'true'
        timeout-minutes: 20
        env:
          BASE: ${{ github.event.pull_request.base.sha }}
        run: bun relay/mutation-changed.ts "$BASE"
```
