// Not a test file of the suite (relay/test/run.js runs only *.test.js). relay/test/browser-budget.test.ts
// runs it to show a file that ends while a process of its own group runs on, as a Chromium does after
// a file that never closed its browser, leaves nothing running.
'use strict';
const fs = require('fs');
const test = require('node:test');
const { spawn } = require('child_process');
test('leaves a child in its own group running', () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  child.unref();
  if (process.env.HANG_PID_FILE) fs.writeFileSync(process.env.HANG_PID_FILE, String(child.pid));
});
