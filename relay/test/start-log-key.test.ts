// The start log is piped here, as it is under Docker or a log file, so it must not hold the relay key.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
const { relay, until } = require('./helpers.ts');

test('the start log keeps the relay key out when it is not a terminal', async (t) => {
  const R = await relay({ RELAY_KEY: '' });
  t.after(async () => { await R.stop(); await R.remove(); });
  const file = path.join(R.home, '.office-world', 'relay-key');
  const key = await until(() => { try { return (fs.readFileSync(file, 'utf8').match(/^[0-9a-f]{24}$/m) || [])[0]; } catch (e) { return null; } }, 'the key file');
  assert.match(key, /^[0-9a-f]{24}$/);
  assert.ok(!R.output().includes(key), 'the log has no key');
  assert.match(R.output(), /Open .*key=<your relay key>/);
  assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600);
});

test('a key you set is not in the log and is not written', async (t) => {
  const R = await relay({ RELAY_KEY: 'test-chosen-key-77aa-for-the-log' });
  t.after(async () => { await R.stop(); await R.remove(); });
  assert.ok(!R.output().includes('test-chosen-key-77aa-for-the-log'), 'the log has no key');
  assert.match(R.output(), /Key: hidden \(.*it is the RELAY_KEY you set\)/);
  assert.ok(!fs.existsSync(path.join(R.home, '.office-world', 'relay-key')), 'no key file');
});

test('a relay that does not serve the room writes no key file, and says to set RELAY_KEY', async (t) => {
  const os = require('os');
  const r = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'start-key-')));
  fs.mkdirSync(path.join(r, 'garden'));
  fs.writeFileSync(path.join(r, 'garden', 'world.json'), JSON.stringify({ name: 'the garden', channel: 'yard', port: 9101 }));
  fs.writeFileSync(path.join(r, 'garden', 'index.html'), 'x');
  const R = await relay({ RELAY_KEY: '', RELAY_ROOT: r, RELAY_WORLD: 'garden' });
  t.after(async () => { await R.stop(); fs.rmSync(r, { recursive: true, force: true }); });
  assert.match(R.output(), /Key: hidden \(.*set RELAY_KEY to choose one\)/);
  assert.ok(!fs.existsSync(path.join(R.home, '.office-world')), 'no room files');
});
