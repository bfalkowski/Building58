// Not a test file of the suite (relay/test/run.js runs only *.test.js). relay/test/test-cleanup.test.ts
// runs it to show a file that never ends is stopped. Its test starts a child that holds the output open,
// as a relay that no cleanup stopped does, and waits for it, so the file never ends. bun test ends a file
// when its tests end, even with a child still running, so the test itself has to wait.
'use strict';
const fs = require('fs');
const test = require('node:test');
const { spawn } = require('child_process');
test('leaves a child running', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });
  if (process.env.HANG_PID_FILE) fs.writeFileSync(process.env.HANG_PID_FILE, String(child.pid));
  await new Promise((resolve) => child.on('exit', resolve));
});
