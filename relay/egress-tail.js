// Follows a log file that another container appends to (the egress proxy's, relay/egress-proxy.js) and passes
// each new line to a callback, so the room's forwarder can print it in the relay's log. It starts at the end of the file, so a
// restart does not repeat old lines. It waits for the file system's event for the folder, not a timer. A file that
// shrinks, as when the proxy moves it aside, is read again from its start.
'use strict';
const fs = require('fs');
const path = require('path');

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
  return { close: () => watcher.close() };
}

module.exports = { follow };
