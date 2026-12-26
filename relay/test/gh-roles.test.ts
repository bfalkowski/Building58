// Ticket 1260: a Dev and a reviewer get their own gh login with a token of fewer permissions than the App has.
// A fake GitHub (GITHUB_API_URL) hands out installation tokens with the permissions asked for, and answers push,
// merge and comment the way GitHub's documentation says: push asks for contents write; merge asks for contents
// write and pull requests write; a comment asks for pull requests write or issues write. Nothing talks to GitHub,
// so what GitHub really refuses is not checked here.
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { spawn } from 'child_process';
import { signIn } from '../github-app.ts';
import net from 'net';
import { until, ROOT } from './helpers.ts';
import { PERMISSIONS, dirOf, ghEnv, repoNames } from '../gh-roles.ts';
import * as sessionEnv from '../session-env.ts';

const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs1', format: 'pem' }) as string;
const APP = { contents: 'write', pull_requests: 'write', issues: 'write', checks: 'read', statuses: 'read', actions: 'write', metadata: 'read' };
const LEVEL = { read: 1, write: 2 };

async function fakeGitHub(options: { refuseNarrow?: boolean } = {}) {
  const tokens = new Map<string, Record<string, string>>(), asked: any[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}, auth = String(req.headers.authorization || '').replace(/^(Bearer|token) /, '');
      const send = (code, json) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(json)); };
      const can = (need) => { const got = tokens.get(auth); return !!got && Object.entries(need).every(([k, v]) => LEVEL[got[k]] >= LEVEL[v as string]); };
      const url = req.url;
      if (req.method === 'GET' && url === '/app') return send(200, { slug: 'room' });
      if (req.method === 'GET' && url === '/app/installations') return send(200, [{ id: 7, account: { login: 'acme' } }]);
      if (req.method === 'POST' && url === '/app/installations/7/access_tokens') {
        asked.push(body);
        if (options.refuseNarrow && body.permissions) return send(422, { message: 'nope' });
        const asking = body.permissions || APP;
        if (Object.entries(asking).some(([k, v]) => LEVEL[APP[k]] === undefined || LEVEL[v as string] > LEVEL[APP[k]])) return send(422, { message: 'more than the App has' });
        const token = 'ghs_' + ++n;
        tokens.set(token, asking as Record<string, string>);
        return send(201, { token, expires_at: '2026-12-15T05:00:00Z' });
      }
      if (req.method === 'GET' && url === '/users/room%5Bbot%5D') return send(200, { id: 99 });
      const refuse = () => send(403, { message: 'Resource not accessible by integration' });
      if (req.method === 'POST' && url === '/git/push') return can({ contents: 'write' }) ? send(200, {}) : refuse();
      if (req.method === 'PUT' && url === '/repos/acme/app/pulls/1/merge') return can({ contents: 'write', pull_requests: 'write' }) ? send(200, { merged: true }) : refuse();
      if (req.method === 'POST' && url === '/repos/acme/app/issues/1/comments') return can({ pull_requests: 'write' }) || can({ issues: 'write' }) ? send(201, {}) : refuse();
      send(404, { message: 'no' });
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = 'http://127.0.0.1:' + (server.address() as any).port;
  const call = async (method, p, token) => (await fetch(url + p, { method, headers: { Authorization: 'token ' + token }, body: method === 'GET' ? undefined : '{}' })).status;
  return { url, asked, call, close: () => server.close() };
}

const freePort = () => new Promise<any>((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const tokenIn = (dir) => (fs.readFileSync(path.join(dir, 'hosts.yml'), 'utf8').match(/^ {4}oauth_token: (\S+)$/m) || [])[1];

async function signedIn(options: { refuseNarrow?: boolean } = {}) {
  const gh = await fakeGitHub(options);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-roles-'));
  const own = path.join(home, 'gh');
  const was = process.env.GH_CONFIG_DIR;
  process.env.GH_CONFIG_DIR = own;
  const env = { GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: Buffer.from(pem).toString('base64'), GITHUB_API_URL: gh.url, ROOM_REPOS: 'acme/app', GH_CONFIG_DIR: own };
  const done = () => { if (was === undefined) delete process.env.GH_CONFIG_DIR; else process.env.GH_CONFIG_DIR = was; gh.close(); fs.rmSync(home, { recursive: true }); };
  return { gh, env, own, home, done };
}

test('a Dev token can push and comment, a reviewer token can comment but not push, and the relay token does all', async () => {
  const s = await signedIn();
  try {
    await signIn(s.env);
    const relay = tokenIn(s.own), dev = tokenIn(dirOf('dev', s.env)), reviewer = tokenIn(dirOf('reviewer', s.env));
    assert.strictEqual(new Set([relay, dev, reviewer]).size, 3);
    assert.strictEqual(await s.gh.call('POST', '/git/push', dev), 200);
    assert.strictEqual(await s.gh.call('POST', '/repos/acme/app/issues/1/comments', dev), 201);
    assert.strictEqual(await s.gh.call('POST', '/git/push', reviewer), 403);
    assert.strictEqual(await s.gh.call('POST', '/repos/acme/app/issues/1/comments', reviewer), 201);
    assert.strictEqual(await s.gh.call('PUT', '/repos/acme/app/pulls/1/merge', reviewer), 403);
    assert.strictEqual(await s.gh.call('PUT', '/repos/acme/app/pulls/1/merge', relay), 200);
    assert.strictEqual(await s.gh.call('POST', '/git/push', relay), 200);
  } finally { s.done(); }
});

test('the Dev token can still merge on its permissions, the gap a ruleset must close', async () => {
  const s = await signedIn();
  try {
    await signIn(s.env);
    assert.strictEqual(await s.gh.call('PUT', '/repos/acme/app/pulls/1/merge', tokenIn(dirOf('dev', s.env))), 200);
  } finally { s.done(); }
});

test('the narrow tokens are asked for with the role permissions and only the room repos, the relay token with none', async () => {
  const s = await signedIn();
  try {
    await signIn(s.env);
    assert.deepStrictEqual(s.gh.asked, [{}, { permissions: PERMISSIONS.dev, repositories: ['app'] }, { permissions: PERMISSIONS.reviewer, repositories: ['app'] }]);
    for (const role of ['dev', 'reviewer']) assert.ok(!('workflows' in PERMISSIONS[role]) && PERMISSIONS[role].actions !== 'write');
    assert.strictEqual(PERMISSIONS.reviewer.contents, 'read');
  } finally { s.done(); }
});

test('a narrow token that cannot be made leaves the relay sign-in whole, names the role, and the retry makes only the roles', async () => {
  const s = await signedIn({ refuseNarrow: true });
  try {
    const r = await signIn(s.env);
    assert.strictEqual(r.login, 'room[bot]');
    assert.strictEqual(r.botId, 99);
    assert.strictEqual(r.roleErrors.length, 2);
    assert.match(r.roleErrors[0], /the dev token: GitHub answered 422/);
    assert.ok(tokenIn(s.own));
    assert.ok(!fs.existsSync(dirOf('dev', s.env)));
    const before = s.gh.asked.length;
    const again = await signIn(s.env, 'roles');
    assert.strictEqual(again.roleErrors.length, 2);
    assert.ok(s.gh.asked.slice(before).every((b) => b.permissions));
  } finally { s.done(); }
});

test('a Dev and a reviewer session get their own gh folder, other sessions and a room with no App do not', () => {
  const env = { GITHUB_APP_ID: '1', GH_CONFIG_DIR: '/home/node/.config/gh', ROOM_REPOS: 'acme/app' };
  assert.deepStrictEqual(ghEnv('dev', env), { GH_CONFIG_DIR: '/home/node/.config/gh-dev' });
  assert.deepStrictEqual(ghEnv('reviewer', env), { GH_CONFIG_DIR: '/home/node/.config/gh-reviewer' });
  for (const role of ['lead', 'pm', 'manager', null]) assert.deepStrictEqual(ghEnv(role, env), {});
  assert.deepStrictEqual(ghEnv('dev', { GH_CONFIG_DIR: '/x/gh' }), {});
  const built = sessionEnv.build(env, sessionEnv.ghEnv('dev', env));
  assert.strictEqual(built.GH_CONFIG_DIR, '/home/node/.config/gh-dev');
  assert.ok(sessionEnv.names({}).added.includes('GH_CONFIG_DIR'));
});

test('with a session user the role folders are in the shared folder', () => {
  const env = { ROOM_SESSION_USER: 'sess', ROOM_SHARED_DIR: '/home/node/shared' };
  assert.strictEqual(dirOf('dev', env), '/home/node/shared/gh-dev');
  assert.deepStrictEqual(repoNames({ ROOM_REPOS: 'acme/app, acme/web.git acme/app' }), ['app', 'web']);
});

test('the container setup still sets up git when a Dev or reviewer token cannot be made, and says so', async () => {
  const { gitHubApp } = await import('../container-setup.ts');
  const s = await signedIn({ refuseNarrow: true });
  const bin = path.join(s.home, 'bin'), log = path.join(s.home, 'calls.log'), path0 = process.env.PATH;
  fs.mkdirSync(bin);
  for (const name of ['gh', 'git']) { fs.writeFileSync(path.join(bin, name), '#!/bin/sh\necho "' + name + ' $*" >> ' + log + '\n', { mode: 0o755 }); }
  process.env.PATH = bin + path.delimiter + path0;
  try {
    const said = await gitHubApp(s.env);
    const calls = fs.readFileSync(log, 'utf8');
    assert.match(calls, /gh auth setup-git/);
    assert.match(calls, /git config --global user\.name room\[bot\]/);
    assert.match(said, /signed in as the App room\[bot\]/);
    assert.match(said, /Dev and reviewer sessions get no new GitHub login.*may still work.*the dev token/);
  } finally { process.env.PATH = path0; s.done(); }
});

test('the renew loop retries a failed Dev or reviewer token on its own, without making the relay token again', async () => {
  const options = { refuseNarrow: true };
  const s = await signedIn(options);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-renew-'));
  const env = Object.assign({}, process.env, s.env, { PORT: String(await freePort()), FORWARD_PORT: String(await freePort()), HOST: '127.0.0.1', HOME: dir, RELAY_KEY: 'test-key-for-the-relay-tests-for-renew', GITHUB_APP_RENEW_MS: '2000', TEST_SLOTS: '0' });
  for (const name of Object.keys(env)) if (name.startsWith('ROOM_SESSION_')) delete env[name];
  const child = spawn(process.execPath, [path.join(ROOT, 'relay', 'container-forward.ts')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  const relayTokens = () => s.gh.asked.filter((b) => !b.permissions).length;
  try {
    await until(() => /tries them again in a minute/.test(err), 'the first renewal to fail for the roles', 150);
    assert.strictEqual(relayTokens(), 1);
    options.refuseNarrow = false;
    await until(() => fs.existsSync(path.join(dirOf('dev', s.env), 'hosts.yml')) && fs.existsSync(path.join(dirOf('reviewer', s.env), 'hosts.yml')), 'the retry to make the role tokens', 150);
    assert.strictEqual(relayTokens(), 1, 'the retry made only the Dev and reviewer tokens');
  } finally {
    child.kill('SIGTERM');
    await new Promise<any>((r) => child.once('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
    s.done();
  }
});
