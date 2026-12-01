// What is on a session's screen now, read with the parser the room page uses (xterm, here @xterm/headless)
// and not from the bytes the session wrote. Text that was cleared or drawn over is gone from the rows, and
// text drawn with cursor moves is where the cursor put it. One screen per session, fed the same output as
// the viewers and resized with the pty. Plain functions, so the tests run them without a relay.
// See docs/manual/how-it-works.html#known-prompts.
//
//   open(cols, rows) -> screen, an empty screen of that size
//   feed(screen, bytes) -> void, bytes the session wrote, a Buffer or a string
//   resize(screen, cols, rows) -> void
//   rows(screen, then) -> void, calls then(text) once what was fed has been read, with the rows in view
//     joined by newlines, each with its trailing spaces cut
//   close(screen) -> void
'use strict';
const { Terminal } = require('@xterm/headless');

const SCROLLBACK = 0;

function open(cols, rows) {
  return new Terminal({ cols, rows, scrollback: SCROLLBACK, allowProposedApi: true });
}

function feed(screen, bytes) { screen.write(bytes); }

function resize(screen, cols, rows) { screen.resize(cols, rows); }

function rows(screen, then) {
  screen.write('', () => {
    const buffer = screen.buffer.active, lines = [];
    for (let y = 0; y < screen.rows; y++) {
      const line = buffer.getLine(buffer.baseY + y);
      lines.push(line ? line.translateToString(true) : '');
    }
    then(lines.join('\n'));
  });
}

function close(screen) { screen.dispose(); }

module.exports = { open, feed, resize, rows, close };
