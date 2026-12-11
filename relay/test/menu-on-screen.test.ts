// The checks that decide whether it is safe to type (an open menu, the trust question, the prompt sign) read the
// rows in view of the session's screen (relay/screen.ts), not the bytes it wrote. Stand-in sessions, fed real
// terminal output: no relay, no fake claude.
import test from 'node:test';
import assert from 'node:assert';
import * as terminal from '../terminal.ts';
import * as screens from '../screen.ts';

const MENU = 'Do you want to proceed?\r\n❯ 1. Yes\r\n  2. No\r\nEnter to confirm · Esc to cancel';
const TRUST = 'Do you trust the files in this folder?\r\n❯ 1. Yes, I trust this folder\r\n  2. No, exit\r\n';

function session() {
  const t: Record<string, any> = { id: 'x', io: { write() {} }, tail: '', state: 'idle', lastOutAt: 1, lastEnterAt: 0, sinceKey: null, heard: false, hooked: true, trustAnswered: false, screen: screens.open(80, 12), shown: '', shownAt: 0, fed: 0, hiddenAt: 0 };
  t.out = async (bytes) => {
    screens.feed(t.screen, bytes);
    terminal.readRows(t);
    await new Promise<any>((resolve) => screens.rows(t.screen, resolve));
  };
  return t;
}

test('a menu that was drawn and then cleared does not hold typing', async () => {
  const t = session(); t.heard = true;
  await t.out(MENU);
  assert.strictEqual(terminal.questionOnScreen(t), 'menu');
  await t.out('\x1b[2J\x1b[H❯ ');
  assert.strictEqual(terminal.questionOnScreen(t), null);
  assert.strictEqual(terminal.notSafeToType(t), null);
});

test('a menu drawn with cursor moves is found', async () => {
  const t = session(); t.heard = true;
  await t.out('Do\x1b[1Cyou\x1b[1Cwant\x1b[3;1H\x1b[1C\x1b[1C1.\x1b[1CYes\x1b[5;1HEnter\x1b[1Cto\x1b[1Cconfirm');
  assert.strictEqual(terminal.questionOnScreen(t), 'menu');
});

test('the trust question is found only while it is on screen', async () => {
  const t = session();
  await t.out(TRUST);
  assert.strictEqual(terminal.questionOnScreen(t), 'trust');
  await t.out('\x1b[2J\x1b[H❯ ');
  assert.strictEqual(terminal.questionOnScreen(t), null);
});

test('the prompt sign must be on the screen now, not only in the bytes written', async () => {
  const t = session(); t.heard = true;
  await t.out('❯ ');
  assert.strictEqual(terminal.notSafeToType(t), null);
  await t.out('\x1b[2J\x1b[Hworking');
  assert.strictEqual(terminal.notSafeToType(t), 'no_prompt');
});

test('a menu erased with cursor moves is not a menu, though its words were written', async () => {
  const t = session(); t.heard = true;
  await t.out('\x1b[2J\x1b[1;1HDo you want to proceed?\x1b[2;1H❯ 1. Yes\x1b[3;1H  2. No\x1b[4;1HEnter to confirm · Esc to cancel');
  assert.strictEqual(terminal.questionOnScreen(t), 'menu');
  await t.out('\x1b[1;1H\x1b[2K\x1b[2;1H\x1b[2K\x1b[3;1H\x1b[2K\x1b[4;1H\x1b[2K\x1b[1;1H❯ ');
  assert.strictEqual(terminal.questionOnScreen(t), null);
  assert.strictEqual(terminal.notSafeToType(t), null);
});

test('a menu is hidden once the room has answered it, until the next output is read', async () => {
  const t = session(); t.heard = true;
  await t.out(MENU);
  assert.strictEqual(terminal.questionOnScreen(t), 'menu');
  terminal.noteTyping(t, '\r');
  assert.strictEqual(terminal.questionOnScreen(t), null);
  await t.out('\x1b[2J\x1b[H');
  await t.out(MENU);
  assert.strictEqual(terminal.questionOnScreen(t), 'menu');
});
