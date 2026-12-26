// The nightly flaky list (relay/flaky-nightly.ts).
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { plan, parseList } from '../flaky-nightly';

const fail = (name) => '(fail) ' + name + ' [12.00ms]\n';
const pass = '(pass) a fine test [1.00ms]\n';

test('two failures of one test in one night make one entry with count 2', () => {
  const got = plan({ logs: [pass, fail('huddle shares one gh call'), pass, fail('huddle shares one gh call'), pass], standing: '' });
  assert.deepStrictEqual(got.entries.map((e) => [e.name, e.count, e.total]), [['huddle shares one gh call', 2, 2]]);
  assert.match(got.note, /huddle shares one gh call: 2 of 5 runs/);
});

test('a night with no failure adds no note', () => {
  const got = plan({ logs: [pass, pass, pass, pass, pass], standing: '- some old test: 3' });
  assert.deepStrictEqual(got.entries, []);
  assert.strictEqual(got.note, null);
});

test('a test already on the list is counted again, not listed twice', () => {
  const standing = 'Flaky list\n- huddle shares one gh call: 3\n- other test here: 1\n';
  const got = plan({ logs: [fail('huddle shares one gh call'), pass], standing });
  assert.deepStrictEqual(got.entries.map((e) => [e.name, e.count, e.total, e.known]), [['huddle shares one gh call', 1, 4, true]]);
  assert.match(got.note, /already on the list/);
});

test('different tests are separate entries, the most failed first', () => {
  const got = plan({ logs: [fail('first one here') + fail('second one here'), fail('second one here')], standing: '' });
  assert.deepStrictEqual(got.entries.map((e) => [e.name, e.count]), [['second one here', 2], ['first one here', 1]]);
});

test('parseList reads the totals back from a note', () => {
  assert.deepStrictEqual([...parseList('x\n- a test: 2 of 5 runs tonight, 7 in all\n- b test: 4\n')], [['a test', 7], ['b test', 4]]);
});

test('as a command it reads the log files and prints the note', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flaky-'));
  fs.writeFileSync(path.join(dir, '1.log'), fail('command test name'));
  fs.writeFileSync(path.join(dir, '2.log'), pass);
  const out = spawnSync('bun', [path.join(__dirname, '..', 'flaky-nightly.ts'), dir], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, out.stderr);
  assert.strictEqual(JSON.parse(out.stdout).entries[0].name, 'command test name');
  fs.rmSync(dir, { recursive: true });
});

test('a note that marks a known test reads back, so totals keep growing night after night', () => {
  const night1 = plan({ logs: [fail('growing test name')], standing: '' });
  const night2 = plan({ logs: [fail('growing test name')], standing: night1.note || '' });
  const night3 = plan({ logs: [fail('growing test name')], standing: night2.note || '' });
  assert.deepStrictEqual([night2.entries[0].total, night3.entries[0].total, night3.entries[0].known], [2, 3, true]);
});
