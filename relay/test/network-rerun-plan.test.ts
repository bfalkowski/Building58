// A PR red only on a GitHub network failure is rerun once (relay/network-rerun-plan.ts). Each case pairs a log that is
// rerun with the nearest log that must not be.
import test from 'node:test';
import assert from 'node:assert';
import * as plan from '../network-rerun-plan.ts';

const row = (job, step, text) => job + '\t' + step + '\t2026-12-18T10:00:00.0000000Z ' + text;
const NET = [
  row('secrets', 'Run actions/checkout@v4', 'fatal: unable to access \'https://github.com/acme/widgets/\': Failed to connect to github.com port 443 after 133 ms: Couldn\'t connect to server'),
  row('secrets', 'Run actions/checkout@v4', 'Recv failure: Connection reset by peer'),
  row('secrets', 'Run actions/checkout@v4', 'The process \'/usr/bin/git\' failed with exit code 128')
].join('\n');
const REAL = row('unit', 'Run bun run test', '✖ a rule the code must keep (12.5ms)') + '\n' + row('unit', 'Run bun run test', 'Process completed with exit code 1.');

test('a log with only a network failure is rerun, and a real failure is not', () => {
  assert.strictEqual(plan.networkOnly(NET), true);
  assert.strictEqual(plan.networkOnly(REAL), false);
  assert.deepStrictEqual(plan.decide({ logs: [NET], head: 'a'.repeat(40), rec: null }), { act: 'rerun' });
  assert.deepStrictEqual(plan.decide({ logs: [REAL], head: 'a'.repeat(40), rec: null }), { act: 'hold' });
});

test('each pattern of the fixed list counts, and a look-alike does not', () => {
  for (const line of ['Failed to connect to github.com port 443', 'Recv failure: Connection reset by peer', 'Could not resolve host: github.com', 'fatal: unable to access \'https://github.com/a/b/\': The requested URL returned error: 503'])
    assert.strictEqual(plan.networkOnly(row('j', 'Run actions/checkout@v4', line)), true, line);
  for (const line of ['Could not resolve host: registry.npmjs.org', 'Failed to connect to example.com port 443', 'The requested URL returned error: 404', 'fatal: unable to access \'https://github.com/a/b/\': The requested URL returned error: 403', 'Process completed with exit code 1.'])
    assert.strictEqual(plan.networkOnly(row('j', 'Run actions/checkout@v4', line)), false, line);
});

test('a network line next to a real failure is not rerun, in the same step or in another', () => {
  assert.strictEqual(plan.networkOnly(NET + '\n' + row('secrets', 'Run actions/checkout@v4', '✖ a rule the code must keep (1ms)')), false);
  assert.strictEqual(plan.networkOnly(NET + '\n' + REAL), false);
  assert.strictEqual(plan.networkOnly(NET + '\n' + row('lint', 'Run bun run lint', 'Process completed with exit code 1.')), false, 'a failed step with no network line is a real failure');
  assert.strictEqual(plan.networkOnly(NET + '\n' + row('types', 'Run bun run typecheck', 'src/a.ts(1,1): error TS2322: bad')), false);
});

test('a log with no failed step is not a network failure', () => {
  assert.strictEqual(plan.networkOnly(''), false);
  assert.strictEqual(plan.networkOnly('\n \n'), false);
  assert.deepStrictEqual(plan.decide({ logs: [], head: 'a'.repeat(40), rec: null }), { act: 'hold' });
});

test('a head that was rerun is not rerun again, and a new head is', () => {
  const head = 'a'.repeat(40);
  assert.deepStrictEqual(plan.decide({ logs: [NET], head, rec: { head } }), { act: 'hold' });
  assert.deepStrictEqual(plan.decide({ logs: [NET], head: 'b'.repeat(40), rec: { head } }), { act: 'rerun' });
});

test('every failed log must be a network failure', () => {
  const head = 'a'.repeat(40);
  assert.deepStrictEqual(plan.decide({ logs: [NET, NET], head, rec: null }), { act: 'rerun' });
  assert.deepStrictEqual(plan.decide({ logs: [NET, REAL], head, rec: null }), { act: 'hold' });
});

test('lines with no job and step columns are read as one step', () => {
  assert.strictEqual(plan.networkOnly('fatal: unable to access \'https://github.com/a/b/\': Failed to connect to github.com port 443\n'), true);
  assert.strictEqual(plan.networkOnly('Failed to connect to github.com port 443\n✖ a rule the code must keep (1ms)'), false);
});
