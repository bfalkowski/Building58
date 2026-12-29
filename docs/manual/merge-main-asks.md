# Asks to merge main

The relay asks a Dev to merge main when its PR conflicts with main, when a PR that changes the API version merged first, or when
another PR's fix for a shared failure merged. Each ask at a new head counts once for the PR.

- More than 3 asks in a row is a failure. The PR gets a failure channel (`#failure-merge-main-<PR number>`), the Lead is told at
  once, and the count is in the post. Each further ask posts the new count. The channel is archived when its PR is done.
- A push that is not a merge of main starts the count again. Asking again at the same head adds nothing.
- The counts are kept in memory (`relay/main-asks.ts`), so a restart starts them again.

When a merge of main changes none of the files the Dev changed, the relay's message and the Dev's brief say: run the tests of the
files you changed, push, stop. CI runs the full suite. When the merge changes a file the Dev changed, or the relay cannot tell, the
message asks for the full suite in the foreground, as before (`relay/conflict-text.ts`).
