// An Update the relay starts by itself does not pull a change to the room's setup (relay/setup-files.ts,
// relay/update.ts): through a real relay whose Update folder is a clone of a fake origin, as in
// relay/test/main-moves.test.ts. The main poll holds it and Needs you asks the person, who pulls it with Update.
// A change to the rest of the relay's code is still pulled by itself, and SETUP_GATE=off pulls the setup by itself too.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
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

test('the main poll holds a change to package.json for the person, Needs you says so, and the person\'s Update pulls it', async (t) => {
  const { R, src, dir, start } = await room(t);
  const next = push(src, 'package.json', 'planted');
  await until(() => R.output().includes('so the main poll starts an update.'), 'the poll to start an update');
  await until(() => R.output().includes('changes the room\'s setup (package.json), so the relay does not pull it by itself'), 'the update to be held');
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), start, 'the relay\'s folder did not take it');
  const item = await until(async () => (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'relay-behind'), 'a Needs you item');
  assert.match(item.line, new RegExp('Main at ' + next.slice(0, 7) + ' changes the room\'s setup \\(package\\.json\\)'));
  assert.match(item.line, /press Update in the room bar/);

  const pressed = await R.call('POST', '/update', {});
  assert.ok(pressed.status < 300, JSON.stringify(pressed.body));
  await until(() => sh(dir, 'rev-parse', 'HEAD') === next, 'the person\'s Update to pull it: ' + JSON.stringify(pressed.body));
});

test('the main poll holds a change to the container, and still pulls a change to the relay\'s code by itself', async (t) => {
  const { R, src, dir, start } = await room(t);
  push(src, 'docker/start.sh', 'container');
  await until(() => R.output().includes('changes the room\'s setup (docker/start.sh)'), 'the container change to be held');
  assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), start);
  const { R: R2, src: src2, dir: dir2 } = await room(t);
  const code = push(src2, 'relay/worker.ts', 'code');
  await until(() => sh(dir2, 'rev-parse', 'HEAD') === code, 'the relay\'s folder to take a relay code change by itself');
  assert.ok(!R2.output().includes('so the relay does not pull it by itself'));
});

test('with SETUP_GATE=off the main poll pulls a change to package.json by itself', async (t) => {
  const { src, dir } = await room(t, { SETUP_GATE: 'off' });
  const next = push(src, 'package.json', 'trusted');
  await until(() => sh(dir, 'rev-parse', 'HEAD') === next, 'the relay\'s folder to take it');
});

const fakeGh = (dir, merger) => {
  const file = path.join(dir, 'gh-fake.ts');
  fs.writeFileSync(file, '#!/usr/bin/env bun\nconst { execFileSync } = require("child_process");\nconst sha = execFileSync("git", ["rev-parse", "origin/main"], { encoding: "utf8" }).trim();\nconst route = process.argv[3];\nprocess.stdout.write(JSON.stringify(/reviews/.test(route) ? [] : { merged: true, merge_commit_sha: sha, merged_by: { login: ' + JSON.stringify(merger.login) + ', type: ' + JSON.stringify(merger.type) + ' } }));\n', { mode: 0o755 });
  return file;
};

test('the main poll pulls a setup change in a PR a person merged and logs the PR, and holds the same change when the App merged it', async (t) => {
  const person = await room(t, { GH_CMD: fakeGh(fs.mkdtempSync(path.join(os.tmpdir(), 'fakegh-')), { login: 'boss', type: 'User' }) });
  const next = push(person.src, 'package.json', 'Merge pull request #1613 from x/y');
  await until(() => sh(person.dir, 'rev-parse', 'HEAD') === next, 'the relay\'s folder to take the person\'s setup change');
  assert.ok(person.R.output().includes('package.json changed in PR #1613, which boss merged, so the update pulls it.'));
  const app = await room(t, { GH_CMD: fakeGh(fs.mkdtempSync(path.join(os.tmpdir(), 'fakegh-')), { login: 'room[bot]', type: 'Bot' }) });
  push(app.src, 'package.json', 'Merge pull request #1613 from x/y');
  await until(() => app.R.output().includes('changes the room\'s setup (package.json), so the relay does not pull it by itself'), 'the App\'s setup change to be held');
  assert.strictEqual(sh(app.dir, 'rev-parse', 'HEAD'), app.start);
});
