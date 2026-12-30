// After the second rollback on a commit the relay files one jam ticket and sends one push, and once origin's main moves past it,
// takes the new main by itself (relay/rollback-ticket.ts, relay/update.ts, relay/relay-behind.ts). The relay here
// is a copy of this one in a git folder of its own, and a commit that throws at start is the relay that fails its check.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { formOf } from '../ticket-form.ts';
import test from 'node:test';
import assert from 'node:assert';
import http from 'http';
const { relay, sleep, ROOT } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitAll = (cwd, message) => { sh(cwd, 'add', '-A'); sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message); return sh(cwd, 'rev-parse', 'HEAD'); };
const waitFor = async (fn, what, ms?) => {
  const end = Date.now() + (ms || 60000);
  while (Date.now() < end) { let v = null; try { v = await fn(); } catch (e) { /* between two relays */ } if (v) return v; await sleep(200); }
  throw new Error('Timed out waiting for ' + what);
};
const BROKEN = 'console.error("room link ?key=" + process.env.RELAY_KEY + " and " + "sk-" + "a1B2".repeat(8));\nprocess.stderr.write("x".repeat(150000) + "\\n");\nprocess.stderr.write("the last printed line\\n", () => process.exit(1));\nsetInterval(() => {}, 1000);\n';

test('a rollback files one ticket per failed commit, and the folder stays on main, so main moving past it brings an Update', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(require('os').tmpdir(), 'office-test-')));
  const src = path.join(home, 'src'), origin = path.join(home, 'origin.git'), dir = path.join(home, 'relay-folder');
  sh(home, 'init', '-q', '-b', 'main', src);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'relay', 'office', 'shared', 'package.json'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (!fs.existsSync(path.join(ROOT, f))) continue;
    fs.mkdirSync(path.dirname(path.join(src, f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(src, f));
  }
  const first = commitAll(src, 'the relay');
  sh(home, 'clone', '-q', '--bare', src, origin); sh(home, 'clone', '-q', origin, dir); sh(src, 'remote', 'add', 'origin', origin);
  const push = (file, text, message) => { fs.appendFileSync(path.join(src, file), text); const c = commitAll(src, message); sh(src, 'push', '-q', 'origin', 'main'); return c; };
  const goodFile = path.join(home, '.office-world', 'good-commit.json');
  const good = () => { try { return JSON.parse(fs.readFileSync(goodFile, 'utf8')); } catch (e) { return {}; } };

  const hooked = [];
  const hook = http.createServer((req, res) => { let text = ''; req.on('data', (c) => { text += c; }); req.on('end', () => { hooked.push(text); res.writeHead(200).end('ok'); }); });
  await new Promise<void>((resolve) => hook.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => hook.close());
  const R = await relay({ RELAY_ALERT_URL: 'http://127.0.0.1:' + (hook.address() as any).port + '/topic', RELAY_ROLLBACK: '1', RELAY_ROLLBACK_SECONDS: '15', RELAY_MAIN_POLL_SECONDS: '1' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const answered = (fn, what) => waitFor(async () => { const v = await fn(); return v === undefined ? null : { v }; }, what).then((r) => r.v);
  const tickets = () => answered(async () => (await R.call('GET', '/tickets')).body.tickets, 'the ticket list');
  const ticketOf = (id) => answered(async () => (await R.call('GET', '/tickets/' + id)).body.ticket, 'the ticket');
  const settledNow = async () => (await R.call('GET', '/update')).body.update === null;
  const settled = () => waitFor(async () => (await R.call('GET', '/update')).body.update === null, 'the update to end');
  const post = (body) => answered(async () => (await R.call('POST', '/update', body)), 'Update to answer');

  await waitFor(() => good().commit === first && /passed its check/.test(R.output()), 'the first commit to pass');
  assert.deepStrictEqual(await tickets(), []);

  const strikes = (sha) => (good().rollbacks || []).filter((r) => r.failed === sha).length;
  const struck = (sha, n) => waitFor(() => strikes(sha) >= n && good().rollback && good().rollback.failed === sha, n + ' rollback(s) from ' + sha.slice(0, 7));

  let broken;
  await t.test('one rollback files no ticket and sends no push, since Update tries the commit once more', async () => {
    broken = push('relay/floor.ts', BROKEN, 'a broken relay');
    await post({});
    await struck(broken, 1);
    assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), first);
  });

  await t.test('the second rollback on the same commit files one jam ticket in Ready with the commit, the reason and the last lines, and sends one push', async () => {
    await settled();
    await post({});
    await struck(broken, 2);
    const [ticket] = await waitFor(async () => { const l = await tickets(); return l.length && l; }, 'the ticket');
    const full = await ticketOf(ticket.id);
    assert.strictEqual(full.status, 'ready');
    assert.strictEqual(full.priority, 'high');
    assert.strictEqual(full.kind, 'jam');
    assert.match(full.title, new RegExp(broken.slice(0, 7)));
    assert.deepStrictEqual(formOf(full.body).lacking, []);
    assert.doesNotMatch(full.body, /name it here|TODO|TBD/);
    assert.match(full.body, new RegExp('Failed commit: ' + broken));
    assert.match(full.body, /PRs it brought in: commit [0-9a-f]{7}/);
    assert.match(full.body, /Why the check failed: .*stopped with exit code 1/);
    assert.match(full.body, /the last printed line/);
    assert.doesNotMatch(full.body + JSON.stringify(good()), /a1B2a1B2|test-key-for-the-relay-tests/);
    assert.match(full.body, /room link \?key=\[removed\]/);
    assert.strictEqual((await tickets()).length, 1);
    await waitFor(() => hooked.length, 'the push');
    assert.strictEqual(hooked.length, 1);
    const a = JSON.parse(hooked[0]);
    assert.strictEqual(a.room, 'Building58');
    assert.match(a.what, /^T-1 Room runs old code: Open the room: it runs old code, since [0-9a-f]{7} stops the relay at start: /);
    assert.match(a.link, /^http:\/\/localhost:/);
    assert.doesNotMatch(hooked[0], /a1B2a1B2|test-key|sk-/);
  });

  await t.test('Update does not try the commit a third time, says why, and sends no second push', async () => {
    await settled();
    const r = await post({});
    assert.strictEqual(r.status, 409); assert.strictEqual(r.body.error, 'pull_failed');
    assert.match(r.body.message, /failed its check 2 times, so Update does not try it again/);
    assert.strictEqual(strikes(broken), 2);
    assert.strictEqual((await tickets()).length, 1);
    assert.strictEqual(hooked.length, 1);
  });

  await t.test('a later commit that fails while the ticket is open adds a note, not a ticket', async () => {
    await settled();
    const again = push('relay/floor.ts', BROKEN, 'still broken');
    await post({});
    await struck(again, 1);
    const [only] = await tickets();
    const noted = await waitFor(async () => { const x = await ticketOf(only.id); return (x.notes || []).length >= 1 && x; }, 'the note');
    assert.match(noted.notes[0].text, new RegExp('now from ' + again));
    assert.match(noted.notes[0].text, /no new ticket/);
    assert.strictEqual((await tickets()).length, 1);
    assert.strictEqual(hooked.length, 1);
  });

  await t.test('a fix on origin\'s main is taken at one step, past the broken commits, with no person', async () => {
    await settled();
    assert.strictEqual(sh(dir, 'symbolic-ref', '--short', 'HEAD'), 'main', 'the folder stays on main after the rollback');
    fs.writeFileSync(path.join(src, 'relay/floor.ts'), fs.readFileSync(path.join(src, 'relay/floor.ts'), 'utf8').replaceAll(BROKEN, ''));
    const fixed = commitAll(src, 'the fix'); sh(src, 'push', '-q', 'origin', 'main');
    await waitFor(async () => { await post({}); return sh(dir, 'rev-parse', 'HEAD') === fixed && (await settledNow()); }, 'the fix to pass its check', 90000);
    assert.strictEqual(sh(dir, 'symbolic-ref', '--short', 'HEAD'), 'main');
    assert.strictEqual(sh(dir, 'rev-parse', 'HEAD'), fixed);
    assert.strictEqual((await R.call('GET', '/update')).body.rollback, null);
    assert.strictEqual((await tickets()).length, 1, 'no new ticket');
    assert.strictEqual(hooked.length, 1, 'no new push');
  });
});
