// The CPU priority of a session's commands. A Dev's build or test run can use every core and starve the
// relay, so the relay delays typing. A Dev's claude starts under `nice`, and every command it runs
// inherits that. Other roles run as before. Where `nice` is missing, the command is left alone.
'use strict';
const fs = require('fs');

const NICE = 10;
const FOUND = ['/usr/bin/nice', '/bin/nice'];

function lowered(role, cmd, found) {
  if (role !== 'dev') return cmd;
  const bin = (found || FOUND).find((p) => fs.existsSync(p));
  return bin ? [bin, '-n', String(NICE), ...cmd] : cmd;
}

module.exports = { lowered, NICE };
