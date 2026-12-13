// An Update the relay starts by itself does not pull a change to the relay's own code (relay/relay-code.ts,
// relay/update.ts): through a real relay whose Update folder is a clone of a fake origin, as in
// relay/test/main-moves.test.ts. The main poll holds it and Needs you asks the person, who pulls it with Update.
// A change to other files is still pulled by itself, and RELAY_CODE_GATE=off pulls relay code by itself too.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const push = (src, file, text) => {
  fs.mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
  fs.appendFileSync(path.join(src, file), text + '\n');
  sh(src, 'add', file);
  sh(src, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', text);
  sh(src, 'push', '-q', 'origin', 'main');
  return sh(src, 'rev-parse', 'HEAD');
};
async function room(t, env = {}) {
  const R0 = await relay({});
  const home = R0.home;
  await R0.kill();
  const src = makeRepo(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const R = await relay(Object.assign({ RELAY_UPDATE_DIR: dir, RELAY_MAIN_POLL_SECONDS: '1' }, env), home);
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const start = sh(src, 'rev-parse', 'HEAD');
  await until(() => R.output().includes('Watching main on origin at ' + start.slice(0, 7)), 'the relay to look at origin');
  return { R, src, dir, start };
}

test('the main poll holds a change to the relay\'s code for the person, Needs you says so, and the person\'s Update pulls it', async (t) => {
  const { R, src, dir, start } = await room(t);
  const next = push(src, 'relay/worker.ts', 'planted');
  await until(() => R.output().includes('so the main poll starts an update.'), 'the poll to start an update');
  await until(() => R.output().includes('changes the relay\'s code (relay/worker.ts), so the relay does not pull it by itself'), 'the update to be held');
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), start, 'the relay\'s folder did not take it');
  const item = await until(async () => (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'relay-behind'), 'a Needs you item');
  assert.match(item.line, new RegExp('Main at ' + next.slice(0, 7) + ' changes the relay\'s own code \\(relay/worker\\.ts\\)'));
  assert.match(item.line, /press Update in the room bar/);

  const pressed = await R.call('POST', '/update', {});
  assert.ok(pressed.status < 300, JSON.stringify(pressed.body));
  await until(() => sh(dir, 'rev-parse', 'HEAD') === next, 'the person\'s Update to pull it: ' + JSON.stringify(pressed.body));
});

test('the main poll holds a change to the room page, and still pulls a change to other files by itself', async (t) => {
  const { R, src, dir, start } = await room(t);
  push(src, 'office/app.js', 'page');
  await until(() => R.output().includes('changes the relay\'s code (office/app.js)'), 'the page change to be held');
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), start);
  const { R: R2, src: src2, dir: dir2 } = await room(t);
  const docs = push(src2, 'docs/notes.md', 'notes');
  await until(() => sh(dir2, 'rev-parse', 'HEAD') === docs, 'the relay\'s folder to take a docs change by itself');
  assert.ok(!R2.output().includes('so the relay does not pull it by itself'));
});

test('with RELAY_CODE_GATE=off the main poll pulls a change to the relay\'s code by itself', async (t) => {
  const { src, dir } = await room(t, { RELAY_CODE_GATE: 'off' });
  const next = push(src, 'relay/worker.ts', 'trusted');
  await until(() => sh(dir, 'rev-parse', 'HEAD') === next, 'the relay\'s folder to take it');
});
