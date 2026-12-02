// Speech bubbles (office/bubbles.js): the manager's deck never repeats a line across a refill, a long
// bubble stays up long enough to read, and a tall bubble moves the tags above it out of its way.
'use strict';
const assert = require('node:assert');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../office/bubbles.js'), 'utf8'), sandbox);
const { GAP, showSecs, deck, stackTags, coversSpot } = sandbox.window.OfficeBubbles;

const lines = ['a', 'b', 'c', 'd', 'e'];
const seeded = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('a refill never starts with the line just said, and holds every line once', () => {
  for (let seed = 1; seed <= 300; seed++) {
    for (const last of lines) {
      const cards = deck(lines, last, seeded(seed));
      assert.deepStrictEqual([...cards].sort(), lines);
      assert.notStrictEqual(cards[cards.length - 1], last, 'the next line out is not the last one said');
    }
  }
  assert.deepStrictEqual([...deck(['only'], 'only', Math.random)], ['only']);
});

test('the shuffle reaches every order, not only some', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 2000; seed++) seen.add(deck(['a', 'b', 'c'], '', seeded(seed)).join(''));
  assert.strictEqual(seen.size, 6);
});

test('a long bubble stays up for 2 seconds plus 1 for each 15 characters, with no cap, and a short one as asked', () => {
  const sixty = 'x'.repeat(60);
  assert.strictEqual(showSecs(sixty, 3, true), 6);
  assert.strictEqual(showSecs('x'.repeat(48), undefined, true), 2 + 48 / 15);
  assert.strictEqual(showSecs('Done', 2, false), 2);
  assert.strictEqual(showSecs('Hm.', undefined, false), 2.5);
});

test('a tag behind a desk with a tall bubble is moved above the bubble, and not under it', () => {
  const tall = { x: 100, y: 300, w: 80, h: GAP + 60 };
  const above = { x: 100, y: 290, w: 80, h: 25 };
  stackTags([tall, above]);
  assert.ok(above.y <= tall.y - tall.h, 'the tag above the bubble clears its top: ' + above.y + ' vs ' + (tall.y - tall.h));
  const flat = { x: 100, y: 300, w: 80, h: 25 };
  const near = { x: 100, y: 290, w: 80, h: 25 };
  stackTags([flat, near]);
  assert.ok(near.y > tall.y - tall.h, 'with a one-line bubble it stacks lower than it does for a tall one');
});

test('a tag that would cover a place that must stay clear moves off it, up by default and down at the top', () => {
  const button = { x: 400, y: 340, hw: 8, hh: 8 };
  const over = { x: 405, y: 350, w: 60, h: 22 };
  stackTags([over], [button]);
  assert.ok(over.y <= button.y - button.hh, 'the tag sits above the place: ' + over.y);
  const beside = { x: 480, y: 350, w: 60, h: 22 };
  stackTags([beside], [button]);
  assert.strictEqual(beside.y, 350, 'a tag that does not reach it stays where it is');
  const high = { x: 400, y: 30, w: 60, h: 22 };
  stackTags([high], [{ x: 400, y: 20, hw: 8, hh: 8 }]);
  assert.ok(high.y - high.h >= 28 && high.y >= high.h, 'at the top it goes below the place and stays on screen: ' + high.y);
  const pair = [{ x: 405, y: 350, w: 60, h: 22 }, { x: 405, y: 346, w: 60, h: 22 }];
  stackTags(pair, [button]);
  for (const t of pair) assert.ok(t.y <= button.y - button.hh || t.y - t.h >= button.y + button.hh, 'both clear it: ' + t.y);
  assert.ok(Math.abs(pair[0].y - pair[1].y) >= 22, 'and they still clear each other');
});

test('a tag over a wall button spot lets the click through, and a tag beside it keeps it', () => {
  const spots = [{ x: 410, y: 327 }];
  assert.strictEqual(coversSpot({ x: 410, y: 340, w: 80, h: 25 }, spots), true, 'the spot is inside the tag');
  assert.strictEqual(coversSpot({ x: 380, y: 335, w: 80, h: 25 }, spots), true, 'the spot is near the tag edge');
  assert.strictEqual(coversSpot({ x: 410, y: 300, w: 80, h: 25 }, spots), false, 'the tag sits above the spot');
  assert.strictEqual(coversSpot({ x: 600, y: 340, w: 80, h: 25 }, spots), false, 'the tag is off to the side');
  assert.strictEqual(coversSpot({ x: 410, y: 340, w: 80, h: 25 }, []), false, 'no buttons on this floor');
});
