// The repo's own setup (relay/repo-setup.ts): the file is read from the main checkout, copies are refused unless safe,
// and setup runs with the session environment and ends at its limit.
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as setup from '../repo-setup.ts';
import { until } from './helpers.ts';

const FAKE = ['aB3dE5', 'gH7jK9', 'mN1pQ3'].join('');
const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function pair(ignore = 'local/\n*.gen\n') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-setup-'));
  const top = path.join(dir, 'top'), folder = path.join(dir, 'folder');
  fs.mkdirSync(top);
  sh(top, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(top, '.gitignore'), ignore);
  fs.writeFileSync(path.join(top, 'a.txt'), 'hi\n');
  sh(top, 'add', '.');
  sh(top, 'commit', '-qm', 'init');
  sh(top, 'worktree', 'add', '-q', '-b', 'task', folder);
  return { dir, top, folder };
}
const put = (top, file, text) => { fs.mkdirSync(path.dirname(path.join(top, file)), { recursive: true }); fs.writeFileSync(path.join(top, file), text); };

test('read', async (t) => {
  const { dir, top } = pair();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await t.test('a repo with no file has none', () => assert.deepStrictEqual(setup.read(top), { found: false }));
  await t.test('reads the three parts', () => {
    put(top, setup.FILE, JSON.stringify({ setup: ' make ', cleanup: 'make down', copy: ['local/x'] }));
    assert.deepStrictEqual(setup.read(top), { found: true, setup: 'make', cleanup: 'make down', copy: ['local/x'], problem: null });
  });
  await t.test('a file that is not right is a problem, not a crash', () => {
    for (const bad of ['{', '[]', '{"setup":3}', '{"copy":"x"}', '{"copy":[1]}']) {
      put(top, setup.FILE, bad);
      assert.ok(setup.read(top).problem, bad);
    }
  });
  await t.test('a link is not read', () => {
    fs.rmSync(path.join(top, setup.FILE));
    put(top, 'real.json', '{"setup":"x"}');
    fs.symlinkSync('real.json', path.join(top, setup.FILE));
    assert.match(setup.read(top).problem, /not a plain file/);
  });
});

test('copyFiles', async (t) => {
  const { dir, top, folder } = pair();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  put(top, 'local/config.json', '{"port": 1}\n');
  put(top, 'out.gen', 'generated\n');
  put(top, 'plain.txt', 'not ignored\n');
  put(top, '.env', 'A=1\n');
  put(top, 'local/.env.production', 'A=1\n');
  put(top, 'local/key.pem', 'x\n');
  put(top, 'local/notes', 'api_key = "' + FAKE + '"\n');
  put(dir, 'outside.gen', 'outside\n');
  fs.symlinkSync(path.join(dir, 'outside.gen'), path.join(top, 'link.gen'));
  const refusal = async (entry) => { const r = await setup.copyFiles(top, folder, [entry]); assert.deepStrictEqual(r.copied, [], entry); assert.strictEqual(r.refused.length, 1, entry); return r.refused[0].why; };

  await t.test('copies an ignored file, with its folders', async () => {
    const r = await setup.copyFiles(top, folder, ['local/config.json', 'out.gen']);
    assert.deepStrictEqual(r, { copied: ['local/config.json', 'out.gen'], refused: [] });
    assert.strictEqual(fs.readFileSync(path.join(folder, 'local/config.json'), 'utf8'), '{"port": 1}\n');
    assert.strictEqual(sh(folder, 'status', '--porcelain'), '', 'git shows nothing');
  });
  await t.test('refuses .. and an absolute path', async () => {
    assert.match(await refusal('../outside.gen'), /\.\./);
    assert.match(await refusal('local/../../outside.gen'), /\.\./);
    assert.match(await refusal(path.join(dir, 'outside.gen')), /absolute/);
    assert.ok(!fs.existsSync(path.join(dir, 'folder', '..', 'outside.gen', 'x')));
  });
  await t.test('never copies a .env or a key file, whatever the list says', async () => {
    for (const f of ['.env', 'local/.env.production', 'local/key.pem']) { assert.match(await refusal(f), /secret check/); assert.ok(!fs.existsSync(path.join(folder, f)), f); }
  });
  await t.test('never copies a file with a key in it', async () => {
    assert.match(await refusal('local/notes'), /line 1 looks like a key/);
    assert.ok(!fs.existsSync(path.join(folder, 'local/notes')));
  });
  await t.test('refuses a file git does not ignore', async () => {
    assert.match(await refusal('plain.txt'), /does not ignore/);
    assert.ok(!fs.existsSync(path.join(folder, 'plain.txt')));
  });
  await t.test('refuses a link that leaves the repo, a missing file and a folder', async () => {
    assert.match(await refusal('link.gen'), /leaves the repo/);
    assert.match(await refusal('missing.gen'), /no such file/);
    assert.match(await refusal('local'), /not a plain file/);
  });
  await t.test('refuses to write through a link in the checkout', async () => {
    fs.mkdirSync(path.join(dir, 'elsewhere'));
    fs.symlinkSync(path.join(dir, 'elsewhere'), path.join(folder, 'viaLink'));
    put(top, 'viaLink/x.gen', 'x\n');
    const why = await refusal('viaLink/x.gen');
    assert.match(why, /does not ignore/);
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'elsewhere')), [], 'nothing written outside');
  });
  await t.test('a refusal does not stop the next entry', async () => {
    const r = await setup.copyFiles(top, folder, ['.env', 'out.gen']);
    assert.deepStrictEqual([r.copied, r.refused.length], [['out.gen'], 1]);
  });
});

test('run', async (t) => {
  const { dir, folder } = pair();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await t.test('runs in the checkout and keeps the last lines of what it said', async () => {
    const r = await setup.run('pwd; for i in $(seq 1 40); do echo line $i; done; echo oops >&2; exit 4', folder, { timeoutMs: 10000 });
    assert.strictEqual(r.ok, false);
    assert.match(r.output, /line 40\noops\nSetup ended with code 4\./);
    assert.doesNotMatch(r.output, /line 10\b/, 'only the last lines');
    assert.strictEqual((await setup.run('pwd', folder)).output, fs.realpathSync(folder));
  });
  await t.test('never sees the relay\'s keys', async () => {
    process.env.RELAY_KEY = 'a-key-for-this-test';
    process.env.RELAY_TICKET_KEY = 'another-key-for-this-test';
    try {
      const r = await setup.run('echo "[$RELAY_KEY][$RELAY_TICKET_KEY]"', folder);
      assert.strictEqual(r.output, '[][]');
    } finally { delete process.env.RELAY_KEY; delete process.env.RELAY_TICKET_KEY; }
  });
  await t.test('leaves out a line the secret check flags', async () => {
    const r = await setup.run('echo fine; printf \'api_key = "%s"\\n\' ' + FAKE + '; exit 1', folder);
    assert.match(r.output, /^fine\n\[a line the secret check flags is left out\]\nSetup ended with code 1\.$/);
  });
  await t.test('ends at its limit, with what it started', async () => {
    const mark = path.join(dir, 'child-pid');
    const r = await setup.run('echo started; sleep 300 & echo $! > ' + JSON.stringify(mark) + '; wait', folder, { timeoutMs: 400 });
    assert.deepStrictEqual([r.ok, r.timedOut], [false, true]);
    assert.match(r.output, /started\nSetup ran longer than 1 seconds and was ended\./);
    const pid = Number(fs.readFileSync(mark, 'utf8'));
    const state = () => { try { return fs.readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ')[1][0]; } catch (e) { return 'gone'; } };
    await until(() => ['gone', 'Z'].includes(state()), 'the process it started to end, now ' + state());
  });
});

test('trusted', () => {
  const { dir, top } = pair();
  assert.strictEqual(setup.trusted(top, { lead: undefined, approved: false }), true, 'the person started it');
  assert.strictEqual(setup.trusted(top, { lead: { role: 'lead' }, approved: false }), false, 'the Lead started a ticket nobody approved');
  assert.strictEqual(setup.trusted(top, { lead: { role: 'lead' }, approved: true }), true);
  assert.strictEqual(setup.trusted(null, {}), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('setUp', async (t) => {
  const { dir, top, folder } = pair();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await t.test('a repo with no file runs nothing', async () => assert.deepStrictEqual(await setup.setUp(top, folder), { ran: false }));
  await t.test('copies, then runs the command in the checkout', async () => {
    put(top, 'local/c', 'v\n');
    put(top, setup.FILE, JSON.stringify({ setup: 'cat local/c > made && echo done', copy: ['local/c', '.env'] }));
    const r: any = await setup.setUp(top, folder);
    assert.deepStrictEqual([r.ran, r.ok, r.output, r.copied, r.refused.map((x) => x.path)], [true, true, 'done', ['local/c'], ['.env']]);
    assert.strictEqual(fs.readFileSync(path.join(folder, 'made'), 'utf8'), 'v\n');
  });
  await t.test('a file that is not right fails the setup with the reason', async () => {
    put(top, setup.FILE, '{');
    const r: any = await setup.setUp(top, folder);
    assert.deepStrictEqual([r.ran, r.ok], [true, false]);
    assert.match(r.output, /not JSON/);
  });
});

test('cleanUp and shown', async (t) => {
  const { dir, top, folder } = pair();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  await t.test('no file, no cleanup or a problem runs nothing, and shows what is there', async () => {
    assert.deepStrictEqual(await setup.cleanUp(top, folder), { ran: false });
    assert.strictEqual(setup.shown(top), null, 'no file shows none');
    put(top, setup.FILE, JSON.stringify({ setup: 'true' }));
    assert.deepStrictEqual(await setup.cleanUp(top, folder), { ran: false });
    put(top, setup.FILE, '{');
    assert.deepStrictEqual(await setup.cleanUp(top, folder), { ran: false });
    assert.strictEqual(setup.shown(top), '{', 'a broken file is shown as it is');
  });
  await t.test('runs in the checkout, reports a failure and a time out, and never throws', async () => {
    put(top, setup.FILE, JSON.stringify({ cleanup: 'pwd; echo bye >&2' }));
    const ok = await setup.cleanUp(top, folder);
    assert.strictEqual(ok.ran && ok.ok, true);
    assert.strictEqual(fs.realpathSync(ok.output.split('\n')[0]), fs.realpathSync(folder));
    assert.match(ok.output, /bye/);
    put(top, setup.FILE, JSON.stringify({ cleanup: 'echo no; exit 4' }));
    const bad = await setup.cleanUp(top, folder);
    assert.deepStrictEqual([bad.ran, bad.ok, bad.timedOut], [true, false, false]);
    put(top, setup.FILE, JSON.stringify({ cleanup: 'sleep 30' }));
    const slow = await setup.cleanUp(top, folder, { timeoutMs: 300 });
    assert.deepStrictEqual([slow.ran, slow.ok, slow.timedOut], [true, false, true]);
    const gone = await setup.cleanUp(top, path.join(dir, 'no-such-folder'));
    assert.deepStrictEqual([gone.ran, gone.ok], [true, false], 'a folder that is gone is a failure, not a throw');
  });
  await t.test('shown gives the file\'s text without control characters', () => {
    put(top, setup.FILE, '{\n  "cleanup": "make down\u0007"\n}');
    assert.strictEqual(setup.shown(top), '{\n  "cleanup": "make down"\n}');
  });
});
