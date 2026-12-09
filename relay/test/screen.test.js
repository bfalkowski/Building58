'use strict';
// The screen of a session (relay/screen.ts) read with real terminal output, and a known prompt found from the
// rows in view (relay/known-prompts.ts). The raw bytes of each case contain the prompt's text, and only the
// rows in view say whether it is on the screen now.
const test = require('node:test');
const assert = require('node:assert');
const screens = require('../screen.ts');
const known = require('../known-prompts.ts');

const MENU = 'Teach auto mode about your environment?\r\n❯ 1. Yes\r\n  2. Not now\r\n  3. Don\'t show again\r\nEnter to confirm · Esc to cancel';

function look(bytes, size) {
  const s = screens.open(size ? size[0] : 80, size ? size[1] : 12);
  for (const b of [].concat(bytes)) screens.feed(s, b);
  return new Promise((resolve) => screens.rows(s, (text) => { screens.close(s); resolve(text); }));
}

test('a menu on the screen is a known prompt, with its choices in the rows', async () => {
  const rows = await look(['some output\r\n', '\x1b[1m\x1b[36mTeach auto mode\x1b[0m about your environment?\r\n', '❯ 1. Yes\r\n  2. Not now\r\n  3. Don\'t show again\r\n']);
  assert.strictEqual(known.identify(rows).id, 'auto-mode-environment');
  assert.match(rows, /3\. Don't show again/);
});

test('a menu that was cleared is not on the screen, though its bytes were written', async () => {
  const rows = await look([MENU, '\x1b[2J\x1b[H❯ ']);
  assert.strictEqual(known.identify(rows), null);
  assert.strictEqual(rows.trim(), '❯');
});

test('a menu that was drawn over by a redrawn prompt is not on the screen', async () => {
  const rows = await look([MENU, '\x1b[5A\x1b[J❯ hello\r\n']);
  assert.strictEqual(known.identify(rows), null);
  assert.match(rows, /❯ hello/);
});

test('a menu drawn again after a cleared one is on the screen', async () => {
  const rows = await look([MENU, '\x1b[2J\x1b[H', MENU]);
  assert.strictEqual(known.identify(rows).id, 'auto-mode-environment');
});

test('words drawn with cursor moves are read where the cursor put them', async () => {
  const rows = await look(['Teach\x1b[1Cauto\x1b[1Cmode\x1b[1Cabout\x1b[1Cyour\x1b[1Cenvironment?\r\n']);
  assert.strictEqual(known.identify(rows).id, 'auto-mode-environment');
  const over = await look(['Teach auto mode about your WRONG\x1b[5D\x1b[Kenvironment?']);
  assert.strictEqual(known.identify(over).id, 'auto-mode-environment');
});

test('a prompt that scrolled off the rows in view is not on the screen', async () => {
  const rows = await look([MENU, '\r\n', 'line\r\n'.repeat(20)], [80, 6]);
  assert.strictEqual(known.identify(rows), null);
});

test('a prompt wrapped over two rows by a narrow terminal is still found', async () => {
  const rows = await look([MENU], [24, 12]);
  assert.strictEqual(known.identify(rows).id, 'auto-mode-environment');
});

test('resizing keeps the screen, and a letter split between two writes is whole', async () => {
  const s = screens.open(80, 12);
  const bytes = Buffer.from('Teach auto mode about your environment? ❯\r\n');
  screens.feed(s, bytes.subarray(0, bytes.length - 3));
  screens.resize(s, 100, 14);
  screens.feed(s, bytes.subarray(bytes.length - 3));
  const rows = await new Promise((resolve) => screens.rows(s, resolve));
  screens.close(s);
  assert.match(rows, /environment\? ❯/);
});
