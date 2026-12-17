// Ticket 1515: a session that runs as the session user has its own home, so it has none of the git
// identity or credential helper the relay's user got at start (relay/container-setup.ts). gitEnv gives
// it both through git's environment config, and the tests ask a real git what it then sees.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as sessionEnv from '../session-env.ts';

function relayHome(config: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'session-git-'));
  fs.writeFileSync(path.join(home, '.gitconfig'), config);
  return home;
}
const SETUP = '[user]\n\tname = room-bot[bot]\n\temail = 99+room-bot[bot]@users.noreply.github.com\n';
function asSession(env: Record<string, string>, ...args: string[]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'session-home-'));
  const clean: Record<string, string> = { PATH: process.env.PATH || '', HOME: home, GIT_CONFIG_NOSYSTEM: '1' };
  return execFileSync('git', args, { env: { ...clean, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('a session user gets the relay user\'s git identity and git push credentials', () => {
  const base = { HOME: relayHome(SETUP), ROOM_SESSION_USER: 'session', GH_TOKEN: 'x' };
  const env = sessionEnv.gitEnv(base);
  assert.equal(asSession(env, 'var', 'GIT_AUTHOR_IDENT').replace(/ \d+ [+-]\d{4}$/, ''), 'room-bot[bot] <99+room-bot[bot]@users.noreply.github.com>');
  assert.equal(asSession(env, 'config', '--get', 'credential.https://github.com.helper'), '!gh auth git-credential');
});

test('with no session user, or no sign-in to give, it adds nothing', () => {
  assert.deepEqual(sessionEnv.gitEnv({ HOME: relayHome(SETUP), GH_TOKEN: 'x' }), {});
  const env = sessionEnv.gitEnv({ HOME: relayHome(''), ROOM_SESSION_USER: 'session' });
  assert.throws(() => asSession(env, 'config', '--get', 'credential.https://github.com.helper'));
  assert.throws(() => asSession(env, 'config', '--get', 'user.name'));
});

test('a GitHub App room gets the credential helper, and a count already set is kept', () => {
  const base = { HOME: relayHome(SETUP), ROOM_SESSION_USER: 'session', GITHUB_APP_ID: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.pager', GIT_CONFIG_VALUE_0: 'cat' };
  const env = sessionEnv.gitEnv(base);
  const both = { ...base, ...env };
  assert.equal(asSession(both, 'config', '--get', 'core.pager'), 'cat');
  assert.equal(asSession(both, 'config', '--get', 'credential.https://github.com.helper'), '!gh auth git-credential');
  assert.equal(asSession(both, 'config', '--get', 'user.name'), 'room-bot[bot]');
});
