// What a CI check's result means, decided once. Every module that reads a check's conclusion asks
// here (relay/pipeline.ts, relay/huddles.ts, relay/chat.ts, relay/manager-watch.ts, relay/main-ci.ts;
// relay/autopilot-plan.ts reads it through the pipeline). relay/test/ci-conclusion.test.ts fails when one reads it itself.
// classify(check) reads conclusion, then state, then status, and answers one of:
//   pass       SUCCESS, NEUTRAL
//   skipped    SKIPPED
//   fail       FAILURE, ERROR, TIMED_OUT, ACTION_REQUIRED, STARTUP_FAILURE
//   cancelled  CANCELLED. A person or GitHub stopped it, so it is not a failure of the code and is never
//              told to a Dev as one
//   pending    anything else, an empty answer, and a word it does not know: the check has not said yet
// isBad(check) is fail or cancelled: the PR is not green and does not finish by waiting. A pipeline with a
// cancelled check is red, and a Dev is told only about the checks that are fail (failedOf in relay/pipeline.ts).
// lookOf(checks) is none (no checks), failing (any fail), cancelled (any cancelled, none fail), running (any not pass
// or skipped) or passing. The chat board announces failing only. The huddles show cancelled as failing, since a
// cancelled check never finishes by waiting.
// classifyWord(word) does the same for a bare word, such as a workflow run's conclusion.

const WORDS = {
  pass: ['SUCCESS', 'NEUTRAL'],
  skipped: ['SKIPPED'],
  fail: ['FAILURE', 'ERROR', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'],
  cancelled: ['CANCELLED'],
};

function classifyWord(word) {
  const said = String(word || '').toUpperCase();
  for (const [name, list] of Object.entries(WORDS)) if (list.includes(said)) return name;
  return 'pending';
}

function classify(check) {
  const c = check || {};
  return classifyWord(c.conclusion || c.state || c.status);
}

const isBad = (check) => ['fail', 'cancelled'].includes(classify(check));

function lookOf(checks) {
  const list = Array.isArray(checks) ? checks : [];
  if (!list.length) return 'none';
  if (list.some((c) => classify(c) === 'fail')) return 'failing';
  if (list.some((c) => classify(c) === 'cancelled')) return 'cancelled';
  if (list.some((c) => !['pass', 'skipped'].includes(classify(c)))) return 'running';
  return 'passing';
}

export { classify, classifyWord, isBad, lookOf };
