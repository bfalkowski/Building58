// Follows a log file that another container appends to (the egress proxy's, relay/egress-proxy.js) and passes
// each new line to a callback, so the room's forwarder can print it in the relay's log. It starts at the end of the file, so a
// restart does not repeat old lines. It reads on the file system's event for the folder. Bun 1.4 holds an event that
// comes while it hands out the one before until its loop wakes for something else, so a refusal written right after
// another could wait there for good. A check each CHECK_MS wakes the loop and reads what the event did not bring.
// A file that shrinks, as when the proxy moves it aside, is read again from its start.
'use strict';
const fs = require('fs');
const path = require('path');

const CHECK_MS = 1000;

function follow(file, onLine) {
  let offset = 0, partial = '', reading = false, again = false;
  const size = () => { try { return fs.statSync(file).size; } catch (e) { return 0; } };
  offset = size();
  const read = () => {
    if (reading) { again = true; return; }
    const now = size();
    if (now < offset) { offset = 0; partial = ''; }
    if (now === offset) return;
    reading = true;
    const stream = fs.createReadStream(file, { start: offset, end: now - 1, encoding: 'utf8' });
    let got = '';
    stream.on('data', (d) => { got += d; });
    const done = () => {
      offset = now;
      const lines = (partial + got).split('\n');
      partial = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l);
      reading = false;
      if (again) { again = false; read(); }
    };
    stream.on('end', done);
    stream.on('error', () => { reading = false; });
  };
  const watcher = fs.watch(path.dirname(file), (event, name) => { if (!name || name === path.basename(file)) read(); });
  watcher.on('error', () => {});
  watcher.unref();
  const check = setInterval(read, CHECK_MS);
  check.unref();
  return { close: () => { watcher.close(); clearInterval(check); } };
}

module.exports = { follow };
