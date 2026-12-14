// With RELAY_ALERT_URL unset a rollback still files its ticket and sends no alert (relay/rollback-ticket.ts).
// The chat post, which the code makes after the alert step, is waited for, so the check runs after the step. Another test in the same folder shows the alert when it is set (relay/test/rollback-ticket.test.ts).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, sleep, ROOT } = require('./helpers.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitAll = (cwd, message) => { sh(cwd, 'add', '-A'); sh(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message); return sh(cwd, 'rev-parse', 'HEAD'); };
const waitFor = async (fn, what) => {
  const end = Date.now() + 60000;
  while (Date.now() < end) { let v = null; try { v = await fn(); } catch (e) { /* between two relays */ } if (v) return v; await sleep(200); }
  throw new Error('Timed out waiting for ' + what);
};

test('a rollback with RELAY_ALERT_URL unset files the ticket and sends no alert', async (t) => {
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
  const goodFile = path.join(home, '.office-world', 'good-commit.json');
  const good = () => { try { return JSON.parse(fs.readFileSync(goodFile, 'utf8')); } catch (e) { return {}; } };
  const R = await relay({ RELAY_ALERT_URL: '', RELAY_ROLLBACK: '1', RELAY_ROLLBACK_SECONDS: '15', RELAY_MAIN_POLL_SECONDS: '1' }, home, { root: dir });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  await waitFor(() => good().commit === first && /passed its check/.test(R.output()), 'the first commit to pass');
  fs.appendFileSync(path.join(src, 'relay/floor.ts'), 'process.stderr.write("broken\\n", () => process.exit(1));\nsetInterval(() => {}, 1000);\n');
  const broken = commitAll(src, 'a broken relay'); sh(src, 'push', '-q', 'origin', 'main');
  assert.strictEqual((await R.call('POST', '/update', {})).status, 202);
  await waitFor(() => good().rollback && good().rollback.failed === broken, 'the rollback');
  const [ticket] = await waitFor(async () => { const l = (await R.call('GET', '/tickets')).body.tickets; return l.length && l; }, 'the ticket');
  assert.match(ticket.title, new RegExp(broken.slice(0, 7)));
  await waitFor(async () => ((await R.call('GET', '/chat/office')).body.posts || []).some((x) => /so the relay filed/.test(x.text)), 'the relay\'s chat post, which comes after the alert step');
  assert.doesNotMatch(R.output(), /Alert:/);
  assert.strictEqual((await R.call('GET', '/tickets')).body.tickets.length, 1, 'the ticket is filed once');
});
