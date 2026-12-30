// Ticket 2302, epic 2284 part 4: with the setting Keep keys out of each session on, a session's environment holds no Jira
// key and no GH_TOKEN in a GitHub App room, and the session still gets its GitHub login through git's credential helper.
// The helper here is a stand-in gh that reads the token from the role's own GH_CONFIG_DIR, as the real one does.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import * as sessionEnv from '../session-env.ts';
import { dirOf } from '../gh-roles.ts';
import { scrub, jiraSite } from '../scrub.ts';
import * as config from '../config.ts';

const JIRA = { RELAY_JIRA_TOKEN: 'jira-token-value-123', RELAY_JIRA_USER: 'a@b.example', RELAY_JIRA_URL: 'https://acme-test.atlassian.net', RELAY_JIRA_PROJECT: 'ABC' };
const KEYS = { RELAY_KEY: 'k'.repeat(20), GITHUB_APP_PRIVATE_KEY: 'pem', RELAY_DATABASE_URL: 'db-address-for-the-test', GH_TOKEN: 'ghp-room-token', GITHUB_TOKEN: 'ghp-other' };
const tmp = (p: string) => fs.mkdtempSync(path.join(os.tmpdir(), p));

function roomEnv(extra: Record<string, string> = {}) {
  const home = tmp('keys-relay-home-');
  fs.writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = room-bot[bot]\n\temail = 1+room-bot[bot]@users.noreply.github.com\n');
  return { PATH: process.env.PATH || '', HOME: home, ROOM_SESSION_USER: 'session', GITHUB_APP_ID: '1', ROOM_REPOS: 'acme/widgets', GH_CONFIG_DIR: path.join(home, '.config', 'gh'), ...JIRA, ...KEYS, ...extra };
}

function fakeGh(roleDir: string) {
  const bin = tmp('keys-bin-');
  fs.mkdirSync(roleDir, { recursive: true });
  fs.writeFileSync(path.join(roleDir, 'token'), 'one-hour-app-token');
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nif [ -n "$GH_TOKEN" ]; then printf "username=x\\npassword=%s\\n" "$GH_TOKEN"; exit 0; fi\ncat >/dev/null\nprintf "username=x-access-token\\npassword=%s\\n" "$(cat "$GH_CONFIG_DIR/token")"\n', { mode: 0o755 });
  return bin;
}

function pushLogin(env: Record<string, string>, bin: string): string {
  const clean = { ...env, PATH: bin + path.delimiter + process.env.PATH, HOME: tmp('keys-session-home-'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  return execFileSync('git', ['credential', 'fill'], { env: clean, input: 'protocol=https\nhost=github.com\n\n', encoding: 'utf8' });
}

test('with the setting on a Dev has no Jira key and no GH_TOKEN, and still gets its GitHub login through the helper; off, it has them as before', () => {
  const base = roomEnv();
  const role = dirOf('dev', base);
  const bin = fakeGh(role);
  const set = { ...sessionEnv.ghEnv('dev', base), ...sessionEnv.gitEnv(base) };

  const on = sessionEnv.build(base, set, true);
  for (const name of Object.keys(JIRA).concat(Object.keys(KEYS))) assert.strictEqual(on[name], undefined, name + ' is not in the session');
  assert.strictEqual(on.RELAY_JIRA_PROJECT, undefined);
  assert.match(pushLogin(on, bin), /one-hour-app-token/);

  const off = sessionEnv.build(base, set, false);
  assert.strictEqual(off.RELAY_JIRA_TOKEN, JIRA.RELAY_JIRA_TOKEN);
  assert.strictEqual(off.GH_TOKEN, KEYS.GH_TOKEN);
  assert.strictEqual(off.RELAY_KEY, undefined);
  assert.strictEqual(off.GITHUB_APP_PRIVATE_KEY, undefined);
  assert.strictEqual(off.RELAY_DATABASE_URL, undefined);
  assert.match(pushLogin(off, bin), /ghp-room-token/);
});

test('a reviewer loses GH_TOKEN and gets its login; a Lead, a PM and a plain session have no role folder, so they keep GH_TOKEN and lose the Jira key', () => {
  const base = roomEnv();
  const bin = fakeGh(dirOf('reviewer', base));
  const reviewer = sessionEnv.build(base, { ...sessionEnv.ghEnv('reviewer', base), ...sessionEnv.gitEnv(base) }, true);
  assert.strictEqual(reviewer.GH_TOKEN, undefined);
  assert.match(pushLogin(reviewer, bin), /one-hour-app-token/);
  for (const role of ['lead', 'pm', 'manager', null]) {
    const set = role === null ? {} : sessionEnv.ghEnv(role, base);
    assert.deepEqual(set, {});
    const env = sessionEnv.build(base, { ...set, ...sessionEnv.gitEnv(base) }, true);
    assert.strictEqual(env.GH_TOKEN, KEYS.GH_TOKEN, String(role));
    assert.strictEqual(env.RELAY_JIRA_TOKEN, undefined, String(role));
    assert.match(pushLogin(env, bin), /ghp-room-token/);
  }
});

test('env piped to grep for the Jira settings prints nothing with the setting on', () => {
  const on = sessionEnv.build(roomEnv(), {}, true);
  const printed = execFileSync('sh', ['-c', 'env | grep -i jira || true'], { env: { PATH: process.env.PATH || '', ...on }, encoding: 'utf8' });
  assert.strictEqual(printed, '');
  const off = execFileSync('sh', ['-c', 'env | grep -i jira || true'], { env: { PATH: process.env.PATH || '', ...sessionEnv.build(roomEnv(), {}, false) }, encoding: 'utf8' });
  assert.match(off, /RELAY_JIRA_TOKEN/);
});

test('a room with no GitHub App keeps GH_TOKEN, the only GitHub login, and still loses the Jira key', () => {
  const base = roomEnv({ GITHUB_APP_ID: '' });
  delete base.GITHUB_APP_ID;
  const on = sessionEnv.build(base, {}, true);
  assert.strictEqual(on.GH_TOKEN, KEYS.GH_TOKEN);
  assert.strictEqual(on.RELAY_JIRA_TOKEN, undefined);
});

test('the report of names says what the setting takes out', () => {
  const base = roomEnv();
  assert.ok(sessionEnv.names(base, true).removed.includes('RELAY_JIRA_TOKEN'));
  assert.ok(!sessionEnv.names(base, false).removed.includes('RELAY_JIRA_TOKEN'));
  assert.ok(sessionEnv.names(base, false).passedOn.includes('RELAY_JIRA_TOKEN'));
});

test('the setting is off by default and names its environment variable', () => {
  const s = config.SETTINGS.find((x: any) => x.name === 'sessionKeys');
  assert.strictEqual(s.def, false);
  assert.strictEqual(s.env, 'RELAY_SESSION_KEYS');
});

test('the scrub replaces the host of RELAY_JIRA_URL with the Jira site, and leaves a text without it as it was', () => {
  const was = process.env.RELAY_JIRA_URL;
  process.env.RELAY_JIRA_URL = JIRA.RELAY_JIRA_URL;
  try {
    assert.strictEqual(scrub('Moved on Acme-Test.atlassian.net and https://acme-test.atlassian.net/browse/ABC-1'), 'Moved on the Jira site and https://the Jira site/browse/ABC-1');
    assert.strictEqual(jiraSite('see acme-test.atlassian.net'), 'see the Jira site');
    const plain = 'Nothing about the site here, only atlassian.net in general';
    assert.strictEqual(scrub(plain), plain);
    process.env.RELAY_JIRA_URL = '';
    assert.strictEqual(scrub('acme-test.atlassian.net'), 'acme-test.atlassian.net');
  } finally { if (was === undefined) delete process.env.RELAY_JIRA_URL; else process.env.RELAY_JIRA_URL = was; }
});
