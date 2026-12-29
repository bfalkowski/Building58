// The Dev brief (relay/tasks.ts) says to run git push and gh pr create as two commands and not to edit the Skills run line
// to pass the hold, and the hold's refusal says the same (ticket 2276).
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

test('the Dev brief and the hold say: two commands, and never edit the Skills run line', () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'tasks.ts'), 'utf8');
  assert.ok(src.includes('run git push as one command and gh pr create'), 'two commands in the brief');
  assert.ok(src.includes('Never edit the Skills run line'), 'the brief');
});
