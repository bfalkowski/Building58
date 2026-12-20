// A red PR whose failed jobs failed only because the runner could not reach GitHub, as plain functions of a failed
// job's log, so the tests run them on made-up logs. relay/network-rerun.ts reads the log and carries the action out.
//
//   stepsOf(log)    the failed steps of `gh run view --log-failed` output: job, step and the lines of each. A line with no
//     job and step columns belongs to one unnamed step
//   networkOnly(log)   true only when the log has a failed step, every failed step shows a line from NETWORK (a fixed list of
//     failures to reach github.com), and no line shows a real failure (REAL: a failing test, a type error, a lint problem).
//     A network line next to a real failure is not a network failure, and a failed step with no network line is a real one
//   decide({ logs, head, rec })   what to do about a red head:
//     rerun   no rerun of this head yet and every failed log is networkOnly: rerun the failed jobs once
//     hold    anything else: the PR is held as for any red check. A head that was rerun is never rerun again
const NETWORK = [
  /Failed to connect to (?:api\.)?github\.com port 443/i,
  /Recv failure: Connection reset by peer/i,
  /Could not resolve host: (?:[\w.-]+\.)?github(?:usercontent)?\.com/i,
  /unable to access 'https:\/\/(?:[\w.-]+\.)?github\.com[^']*': The requested URL returned error: 5\d\d/i
];
const REAL = [
  /\berror TS\d+/,
  /AssertionError/,
  /✖|\(fail\)|^\s*not ok \d+/u,
  /\b\d+ problems? \(\d+ errors?/,
  /\bFAIL\b/
];
const ROW = /^([^\t\n]*)\t([^\t\n]*)\t\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?(.*)$/u;
const ANSI = new RegExp(String.fromCharCode(27) + '\\[[\\d;]*m', 'g');

function stepsOf(log) {
  const steps = new Map<string, { job: string; step: string; lines: string[] }>();
  for (const raw of String(log || '').split('\n')) {
    if (!raw.trim()) continue;
    const m = raw.match(ROW);
    const job = m ? m[1] : '', step = m ? m[2] : '', line = (m ? m[3] : raw).replace(ANSI, '');
    const key = job + '\t' + step;
    if (!steps.has(key)) steps.set(key, { job, step, lines: [] });
    steps.get(key).lines.push(line);
  }
  return [...steps.values()];
}

const isNetwork = (line) => NETWORK.some((re) => re.test(line));
const isReal = (line) => REAL.some((re) => re.test(line));

function networkOnly(log) {
  const steps = stepsOf(log);
  if (!steps.length) return false;
  return steps.every((s) => s.lines.some(isNetwork) && !s.lines.some(isReal));
}

function decide({ logs, head, rec }) {
  if (!head || !logs || !logs.length) return { act: 'hold' };
  if (rec && rec.head === head) return { act: 'hold' };
  return logs.every(networkOnly) ? { act: 'rerun' } : { act: 'hold' };
}

export { stepsOf, networkOnly, decide, NETWORK, REAL };
