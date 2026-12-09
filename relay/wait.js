#!/usr/bin/env bun
// Waits for a command to end, and always ends itself. It runs the command, passes its output and its
// exit code on, and when the limit in seconds passes it ends the command and its children and exits 124.
// If wait.js itself gets SIGTERM, SIGINT or SIGHUP it ends the command and its children too, and exits
// 128 plus the signal number, so a stopped wait never leaves the command running.
//   bun relay/wait.js --limit 600 -- bun run test
// Exit 2 means a wrong call: no limit, a limit that is not a number from 1 to 86400, or no command.
// Exit 127 means the command could not start.
'use strict';
const os = require('os');
const { spawn } = require('child_process');

const MAX_LIMIT = 86400;
const argv = process.argv.slice(2);
const at = argv.indexOf('--');
const flags = at < 0 ? argv : argv.slice(0, at);
const command = at < 0 ? [] : argv.slice(at + 1);
const given = flags.indexOf('--limit') < 0 ? '' : flags[flags.indexOf('--limit') + 1];
const limit = /^\d+(\.\d+)?$/.test(given || '') ? Number(given) : 0;
if (!(limit >= 1 && limit <= MAX_LIMIT) || !command.length) {
  process.stderr.write('Use: bun relay/wait.js --limit <seconds, 1 to ' + MAX_LIMIT + '> -- <command> [args]\n');
  process.exit(2);
}

const child = spawn(command[0], command.slice(1), { stdio: 'inherit', detached: true });
const endGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { child.kill('SIGKILL'); } };
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  process.stderr.write('wait.js ended it after ' + limit + ' second' + (limit === 1 ? '' : 's') + ': ' + command.join(' ') + '\n');
  endGroup();
}, limit * 1000);
for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(name, () => {
    clearTimeout(timer);
    endGroup();
    process.exit(128 + os.constants.signals[name]);
  });
}
child.on('error', (e) => { clearTimeout(timer); process.stderr.write('wait.js could not run it: ' + e.message + '\n'); process.exit(127); });
child.on('exit', (code, signal) => {
  clearTimeout(timer);
  process.exit(timedOut ? 124 : code === null ? 128 + (os.constants.signals[signal] || 0) : code);
});
