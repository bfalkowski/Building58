// pageScript (relay/page-script.ts) runs an office page script the way the page does, with a window of its own,
// and returns the one name it set. The office scripts are plain browser scripts with no module.exports, so
// this is the only way the relay and the tests reach them.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { pageScript, pageScriptAt, run } from '../page-script.ts';

const OFFICE = path.join(import.meta.dirname, '..', '..', 'office');

test('each office script the relay or a test loads sets one name, and pageScript returns it', () => {
  assert.strictEqual(typeof pageScript('reviews.js').prBrief, 'function');
  assert.ok(Array.isArray(pageScript('board-model.js').COLUMNS));
  assert.strictEqual(typeof pageScript('demo-session.js'), 'function');
  assert.ok(pageScript('manager-lines.js').length > 10);
  assert.strictEqual(pageScript('roster.js').company, 'Building58');
  for (const f of ['seats.js', 'poses.js', 'figures.js', 'holidays.js', 'look.js']) assert.strictEqual(typeof pageScript(f), 'object', f);
});

test('a script runs once, and its values are this realm\'s, so deepStrictEqual compares them', () => {
  assert.strictEqual(pageScript('reviews.js'), pageScript('reviews.js'));
  assert.strictEqual(pageScriptAt(path.join(OFFICE, 'roster.js')), pageScript('roster.js'), 'a full path is the same script');
  const lines = pageScript('manager-lines.js');
  assert.strictEqual(Object.getPrototypeOf(lines), Array.prototype);
  assert.deepStrictEqual(lines.slice(0, 1), [lines[0]]);
});

test('a script that sets no name, or two, is refused, and one name is returned', () => {
  assert.deepStrictEqual(run('window.A = [1, 2];', 'one.js'), [1, 2]);
  assert.throws(() => run('const a = 1;', 'none.js'), /none\.js set no name on window, not one/);
  assert.throws(() => run('window.A = 1; window.B = 2;', 'two.js'), /two\.js set 2 names on window \(A, B\), not one/);
});

test('no office or shared script uses module.exports or require', () => {
  const bad = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) { if (d.name !== 'node_modules') walk(p); return; }
    if (!d.name.endsWith('.js')) return;
    const text = fs.readFileSync(p, 'utf8');
    if (/\bmodule\.exports\b|(?<![\w.])require\(/.test(text)) bad.push(path.relative(path.join(OFFICE, '..'), p));
  });
  walk(OFFICE);
  walk(path.join(OFFICE, '..', 'shared'));
  assert.deepStrictEqual(bad, []);
  assert.ok(/\bmodule\.exports\b/.test('  if (typeof module !== \'undefined\') module.exports = api;'), 'the scan sees the old line');
  assert.ok(!/(?<![\w.])require\(/.test('const r = createRequire(x); x.require(y)'), 'and not a method named require');
});
