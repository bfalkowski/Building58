#!/usr/bin/env node
// Waits for a command to end, and always ends itself. It runs the command, passes its output and its
// exit code on, and when the limit in seconds passes it ends the command and its children and exits 124.
//   node relay/wait.js --limit 600 -- npm test
// Exit 2 means a wrong call, no limit or no command.
'use strict';
const { spawn } = require('child_process');

const argv = process.argv.slice(2);
const at = argv.indexOf('--');
const flags = at < 0 ? argv : argv.slice(0, at);
const command = at < 0 ? [] : argv.slice(at + 1);
const limit = Number(flags[flags.indexOf('--limit') + 1]);
if (flags.indexOf('--limit') < 0 || !(limit > 0) || !command.length) {
  process.stderr.write('Use: node relay/wait.js --limit <seconds> -- <command> [args]\n');
  process.exit(2);
}

const child = spawn(command[0], command.slice(1), { stdio: 'inherit', detached: true });
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  process.stderr.write('wait.js ended it after ' + limit + ' second' + (limit === 1 ? '' : 's') + ': ' + command.join(' ') + '\n');
  try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { child.kill('SIGKILL'); }
}, limit * 1000);
child.on('error', (e) => { clearTimeout(timer); process.stderr.write('wait.js could not run it: ' + e.message + '\n'); process.exit(127); });
child.on('exit', (code, signal) => {
  clearTimeout(timer);
  process.exit(timedOut ? 124 : code === null ? 128 + (require('os').constants.signals[signal] || 0) : code);
});
