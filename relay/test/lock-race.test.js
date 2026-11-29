// Two relays that start together can both find one stale lock. Exactly one takes it (relay/lockfile.js).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const test = require('node:test');
const assert = require('node:assert');

const TAKE = "const { claim } = require(process.argv[1]); process.stdout.write(String(claim(process.argv[2])));";

// A winner stays alive, and its command line names relay/server.js, so a loser sees a live relay.
const run = (file) => new Promise((resolve) => {
  const c = spawn(process.execPath, ['-e', TAKE + 'setTimeout(() => {}, 30000);', path.join(__dirname, '..', 'lockfile.js'), file, 'relay/server.js'], { stdio: ['ignore', 'pipe', 'inherit'] });
  c.stdout.once('data', (d) => resolve({ c, said: String(d) }));
});

test('two takeovers of one stale lock: exactly one wins', async () => {
  for (let round = 0; round < 20; round++) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lockrace-')), file = path.join(d, 'tasks.json');
    try {
      fs.writeFileSync(file + '.lock', '999999');
      const both = await Promise.all([run(file), run(file)]);
      both.forEach((x) => x.c.kill());
      const results = both.map((x) => x.said);
      assert.strictEqual(results.filter((x) => x === 'true').length, 1, 'round ' + round + ': ' + results.join());
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});
