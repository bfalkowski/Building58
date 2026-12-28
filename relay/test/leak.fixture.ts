// Not a test file of the suite. relay/test/leak-check.test.ts runs it to show the end check of relay/test/run.js fails the run when a
// test left a process running. It passes, and leaves a child in a session of its own with its output closed, so only the run's
// TEST_RUN_ID in the child's environment says whose it is. Without LEAK_PID_FILE it leaves nothing.
import fs from 'fs';
import test from 'node:test';
import { spawn } from 'child_process';
test('leaves a child nobody holds', () => {
  if (!process.env.LEAK_PID_FILE) return;
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', detached: true });
  child.unref();
  fs.writeFileSync(process.env.LEAK_PID_FILE, String(child.pid));
});
