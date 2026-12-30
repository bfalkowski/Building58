// The texts behind the info icons of the Metrics page (office/metrics-info.js): every entry has the four parts
// (what it measures, how it is counted, a good value, what to do), none is empty, all use plain words, every dial
// has one, and every key names a dial of office/metrics-dials.js, a card of its floors or a tile, and every tile key names a tile that office/metrics.js lists (tileList and drawBoard). The page's own
// check, that each card, dial and tile on it has a text or is on the pending list, is in relay/test/browser/metrics-info.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const OFFICE = path.join(import.meta.dirname, '..', '..', 'office');
const load = (file, win) => vm.runInThisContext('(function (window) {' + fs.readFileSync(path.join(OFFICE, file), 'utf8') + '\n})')(win);
const win: Record<string, any> = {};
load('metrics-dials.js', win);
load('metrics-info.js', win);
const I = win.MetricsInfo, D = win.MetricsDials;
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

test('every dial has a text', () => {
  for (const key of D.ORDER) assert.ok(I.filled(I.get('dial:' + key)), 'dial ' + key + ' has no text');
});

test('every entry has all four parts, each a real sentence in plain words', () => {
  const keys = Object.keys(I.INFO);
  assert.ok(keys.length >= 8);
  for (const key of keys) {
    assert.match(key, /^(dial|card|tile|notice):.+/, key + ' is a dial, card, tile or notice key');
    assert.ok(I.filled(I.INFO[key]), key + ' is filled');
    assert.deepStrictEqual(Object.keys(I.INFO[key]).sort(), I.FIELDS.map((f) => f[0]).sort(), key + ' has the four parts and no other');
    for (const [field] of I.FIELDS) {
      const text = I.INFO[key][field];
      assert.ok(text.length >= 12 && text.length <= 520, key + ' ' + field + ' is ' + text.length + ' characters');
      assert.ok(/[.!]$/.test(text), key + ' ' + field + ' ends as a sentence');
      assert.ok(!/[\u2013\u2014]/.test(text), key + ' ' + field + ' has a dash that is not plain');
      assert.ok(text === text.trim() && !/\s{2}/.test(text), key + ' ' + field + ' has stray spaces');
    }
  }
});

test('a dial key names a dial and a card key names a card of a floor or of Plain', () => {
  const cards = new Set(Object.values(D.LAYOUT).flat().concat(['merged', 'per-ticket', 'where', 'outcomes', 'rounds', 'stalls', 'waits', 'this-room', 'dial-guide', 'lessons']));
  for (const key of Object.keys(I.INFO)) {
    const [kind, name] = [key.split(':')[0], key.slice(key.indexOf(':') + 1)];
    if (kind === 'dial') assert.ok(D.ZONES[name], key + ' is a dial');
    if (kind === 'card') assert.ok(cards.has(name), key + ' is a card');
    if (kind === 'notice') assert.ok(['stall', 'waits'].includes(name), key + ' is a notice');
  }
});

const pageTiles = () => {
  const src = fs.readFileSync(path.join(OFFICE, 'metrics.js'), 'utf8');
  const names = new Set<string>();
  for (const fn of ['tileList', 'drawBoard']) {
    const start = src.indexOf('function ' + fn + '(');
    assert.ok(start >= 0, 'office/metrics.js has ' + fn);
    const body = src.slice(start, src.indexOf('\n  }\n', start));
    for (const m of body.matchAll(/^\s*\['([^']+)', /gm)) names.add(m[1]);
  }
  return names;
};

test('a tile key names a tile that the page lists, so a renamed tile does not lose its icon', () => {
  const tiles = pageTiles();
  assert.ok(tiles.size >= 16, 'read the tiles from the page: ' + tiles.size);
  for (const key of Object.keys(I.INFO).filter((k) => k.startsWith('tile:'))) {
    assert.ok(tiles.has(key.slice(5)), key + ' names no tile of office/metrics.js: a tile was renamed or removed');
  }
});

test('a missing, empty or partial entry has no panel and is not filled', () => {
  assert.strictEqual(I.get('card:nope'), null);
  assert.strictEqual(I.get('toString'), null);
  assert.strictEqual(I.panel('card:nope', escape), '');
  assert.strictEqual(I.filled(null), false);
  assert.strictEqual(I.filled({}), false);
  assert.strictEqual(I.filled({ measures: 'a', counted: 'b', good: 'c', bad: '   ' }), false);
  assert.strictEqual(I.filled({ measures: 'a', counted: 'b', good: 'c', bad: 'd' }), true);
});

test('the panel holds the four headings and the text, escaped', () => {
  const html = I.panel('tile:PRs with no self-review', escape);
  for (const [, heading] of I.FIELDS) assert.ok(html.includes('<h4>' + heading + '</h4>'), heading);
  assert.ok(html.includes('code-review'));
  I.INFO['card:__probe'] = { measures: '<b>a</b> & b', counted: 'c', good: 'd', bad: 'e' };
  try { assert.ok(I.panel('card:__probe', escape).includes('&lt;b&gt;a&lt;/b&gt; &amp; b')); } finally { delete I.INFO['card:__probe']; }
});

test('the Skill calls and self-review texts say what the code counts', () => {
  const calls = I.get('tile:Skills used').counted, review = I.get('tile:PRs with no self-review').counted;
  assert.ok(/Skill tool/.test(calls) && /SKILL.md/.test(calls) && /Skills run:/.test(calls) && /not counted/.test(calls) && /Skills typed in/.test(calls), 'Skills used: the typed first message is not counted, and where it is');
  assert.ok(/gh pr create/.test(review) && /code-review/.test(review), 'self-review: the rule names gh pr create and code-review');
});

test('the cards that were pending have a text, and a key with no text is refused', () => {
  const keys = ['card:health-memory', 'card:health-events', 'card:health-processes', 'card:health-uptime', 'card:health-restarts', 'card:health-pauses', 'card:health-mutation', 'card:usd-day', 'card:usd-roles', 'card:tokens-day', 'card:tokens-roles', 'card:tokens-writes', 'card:tokens-role-day', 'card:tokens-biggest', 'card:tokens-none', 'card:dial-guide', 'notice:stall', 'notice:waits'];
  for (const key of keys) assert.ok(I.filled(I.get(key)), key + ' has no text');
  assert.ok(!I.filled(I.get('card:not-written')), 'a card with no text is not filled');
});

test('the Lessons card has a text that says what its three counts are', () => {
  assert.ok(I.filled(I.INFO['card:lessons']), 'card:lessons has all four parts');
  assert.match(I.INFO['card:lessons'].counted, /check ticket/);
  assert.match(I.INFO['card:lessons'].counted, /check merged in ticket/);
  assert.ok(!I.filled(I.INFO['card:not-a-card']), 'a card with no text is not filled');
});
