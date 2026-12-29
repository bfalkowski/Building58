import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { missing, check, needsOf } from '../reviewer-login.ts';
import { dirOf } from '../gh-roles.ts';

function room(login: 'none' | 'empty' | 'token') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rl-'));
  const env = { GITHUB_APP_ID: '1', GH_CONFIG_DIR: path.join(home, 'gh') };
  if (login !== 'none') {
    const dir = dirOf('reviewer', env);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'hosts.yml'), login === 'token' ? 'github.com:\n    oauth_token: abc\n' : 'github.com:\n    oauth_token:\n');
  }
  return env;
}

test('a reviewer with no gh folder or no token is flagged, one with a token is not', () => {
  assert.match(missing(room('none')), /no hosts\.yml/);
  assert.match(missing(room('empty')), /no token/);
  assert.equal(missing(room('token')), null);
  assert.equal(missing({}), null);
});

test('Needs you shows the item while the login is missing and drops it once it is made', () => {
  const env = room('none');
  assert.deepEqual(needsOf('c1', env), []);
  assert.ok(check('c1', env));
  const [item] = needsOf('c1', env);
  assert.equal(item.kind, 'start-check');
  assert.match(item.line, /cannot post/);
  const dir = dirOf('reviewer', env);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'hosts.yml'), 'oauth_token: x\n');
  assert.deepEqual(needsOf('c1', env), []);
  assert.equal(check('c1', env), null);
});
