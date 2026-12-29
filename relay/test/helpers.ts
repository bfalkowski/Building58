// A real relay with a fake `claude` and its own home folder, so your settings, tasks and sessions
// are not touched. writeWhole swaps a file in whole, so a reader sees the old file or the new one, never half.
// editFakeGitHub changes the fake GitHub's state.json while holding the fake's lock, so no edit is lost.
// until(fn, what) waits for the event up to 30 seconds times TEST_LOAD, which relay/test/run.js sets to the files it runs per core, rounded up, so a loaded run waits longer (loadOf, waitTries; T-2303).
// R.settled(what) waits for the relay's next finished step of that name (relay/settled.ts), so a test does not poll; see relay/test/settled.test.ts.
// R.settled(what, { fresh: true }) ignores steps that finished before the call. R.settledUntil(what, check, label) checks, and after each finished step of that name checks again.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const QUIET_HOST = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-host-'));
fs.writeFileSync(QUIET_HOST + '/meminfo', 'MemTotal: 67108864 kB\nMemAvailable: 67108864 kB\n');
fs.writeFileSync(QUIET_HOST + '/loadavg', '0.00 0.00 0.00 1/100 1\n');

const ROOT = path.join(import.meta.dirname, '..', '..');
function writeWhole(file, text) {
  const part = file + '.' + process.pid + '.part';
  fs.writeFileSync(part, text);
  fs.renameSync(part, file);
}
// Takes the fake GitHub's lock, so its read and write of state.json cannot fall between ours.
function editFakeGitHub(dir, change) {
  const lock = path.join(dir, 'lock'), file = path.join(dir, 'state.json');
  for (let i = 0; ; i++) {
    try { fs.mkdirSync(lock); break; } catch (e) { if (e.code !== 'EEXIST' || i > 500) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
  }
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    change(state);
    writeWhole(file, JSON.stringify(state));
  } finally { fs.rmdirSync(lock); }
}
const sleep = (ms) => new Promise<any>((r) => setTimeout(r, ms));
const onPath = (name) => {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    const file = dir && path.join(dir, name);
    try { fs.accessSync(file, fs.constants.X_OK); return file; } catch (e) { /* not in this folder */ }
  }
  return '';
};
// Runs a command without blocking the test's event loop, and answers { status, stdout, stderr } as spawnSync does, for a nonzero exit too.
const runAsync = (command: string, args: string[], options: { env?: Record<string, string | undefined>, cwd?: string, input?: string } = {}) => new Promise<{ status: number | null, stdout: string, stderr: string }>((resolve, reject) => {
  const child = spawn(command, args, { env: options.env, cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
  child.on('error', reject);
  child.on('close', (status) => resolve({ status, stdout, stderr }));
  child.stdin.on('error', () => {});
  child.stdin.end(options.input || '');
});
// The bun on PATH, which runs every test relay and test file, as it runs the room. With none, a test that starts a relay says so.
const bun = () => onPath('bun') || (() => { throw new Error('No bun on PATH. The relay runs on Bun: install Bun 1.4 or later (https://bun.sh).'); })();
// The node on PATH, for the few tests of what the room does for Node in other repos, such as the slot gate for node --test.
const node = () => onPath('node') || (() => { throw new Error('No node on PATH. This test checks what the room does for a node --test run.'); })();
// It waits for the event, so a longer limit costs a passing test nothing. 10 seconds was not enough on a machine
// running several test suites at once (T-154), so the default is 30.
const loadOf = (jobs: number, cores: number) => Math.max(1, Math.ceil(jobs / Math.max(1, cores)));
const waitTries = (tries: number | undefined, load: string | undefined) => (tries || 300) * Math.max(1, Math.ceil(Number(load)) || 1);
const until = async (fn, what, tries?) => { for (let i = 0; i < waitTries(tries, process.env.TEST_LOAD); i++) { const v = await fn(); if (v) return v; await sleep(100); } throw new Error('Timed out waiting for ' + what); };
// The relay closes a kept-alive connection after 5 idle seconds. A test that blocks for longer, as a few
// execFileSync calls on a busy machine do, cannot see that close, and its next fetch goes out on the dead
// connection and fails with ECONNRESET or "other side closed". The relay closes only an idle connection,
// so that request never reached it, and it is sent again on a new one. A relay that is gone refuses the next try.
const stale = (e) => !!(e && e.cause && ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(e.cause.code));
const send = async (url, options) => {
  for (let tries = 1; ; tries++) {
    try { return await fetch(url, options); } catch (e) { if (!stale(e) || tries >= 3) throw e; }
  }
};
const freePort = () => new Promise<any>((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });

// A fake gh, or another child the relay started, can still be writing into a folder as a test ends,
// so a plain rmSync of it fails with ENOTEMPTY (T-140). This tries again, waiting a little longer each time.
const removeDir = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

function makeRepo(home, name?) {
  const repo = path.join(home, name || 'repo');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['config', 'user.name', 't'], { cwd: repo });
  execFileSync('git', ['config', 'user.email', 't@t'], { cwd: repo });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'hi\n');
  execFileSync('git', ['add', 'a.txt'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init'], { cwd: repo });
  return repo;
}
// A session in a room runs the tests with the room's settings in its shell: RELAY_ROLLBACK, RELAY_WORLD,
// OFFICE_* and CLAUDE_CODE_*. CI has none of them, so a test relay starts without them, and a test that
// wants one sets it in extraEnv (T-222, relay/test/room-env.test.ts). CLAUDE_CONFIG_DIR goes too, so a test reads the
// empty .claude under its own HOME, and one that wants plugins sets it itself. relay/test/run.js uses the same list,
// and so does a test that runs the real hook, or the hook would send its event to the shell's own room.
const ROOM_VARS = /^(RELAY_|OFFICE_|CLAUDE_CODE_|ROOM_SESSION_|CLAUDE_CONFIG_DIR$|ROOM_SHARED_DIR$)/;
// The shell's NODE_OPTIONS and BUN_OPTIONS go too: in a room they hold the slot gate of the room's own checkout, ahead of the one a test relay adds (T-355).
const shellOptions = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => k !== 'NODE_OPTIONS' && k !== 'BUN_OPTIONS'));
const withoutRoom = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !ROOM_VARS.test(k)));
// Every test relay uses the same key, so a relay that lost its port to another run (a parallel
// checkout, or another file here) would let the test talk to that run's relay instead. So the test
// waits until its own child says it listens on its port, and tries a new port if it lost this one.
async function relay(extraEnv?, existingHome?, options?) {
  const home = existingHome || fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  homes.add(home);
  for (let tries = 1; ; tries++) {
    // options.port starts it on that port, as the supervisor starts a relay again after Update.
    try { return await relayOn((options && options.port) || await freePort(), home, extraEnv, existingHome, options); } catch (e) {
      if (!(e.portTaken && tries < 5 && !(options && options.port))) throw e;
    }
  }
}
// A Claude Code folder with every plugin in plugins.json installed at its pinned version and every skill the
// settings name. A test relay's Needs you has no skills line unless the test sets RELAY_NEEDS_SKILLS: '1'.
function skillsHome(home) {
  const dir = path.join(home, '.claude-fixture');
  if (fs.existsSync(dir)) return dir;
  const { plugins } = require('../../plugins.json'), config = require('../config.ts');
  const named = [...config.SETTINGS.filter((x) => x.kind === 'skills').flatMap((x) => String(x.def).split(/[\s,]+/)), ...require('../skills.ts').ROLES.flatMap(require('../skills.ts').coded)].filter(Boolean);
  const list = {};
  for (const p of plugins) {
    const at = path.join(dir, 'plugins', 'cache', p.marketplace, p.name, p.version);
    for (const n of named.filter((x) => x.startsWith(p.name + ':'))) {
      fs.mkdirSync(path.join(at, 'skills', n.split(':')[1]), { recursive: true });
      fs.writeFileSync(path.join(at, 'skills', n.split(':')[1], 'SKILL.md'), '---\nname: ' + n.split(':')[1] + '\n---\n');
    }
    list[p.name + '@' + p.marketplace] = [{ scope: 'user', installPath: at, version: p.version, gitCommitSha: p.commit }];
  }
  fs.writeFileSync(path.join(dir, 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: list }));
  return dir;
}
async function relayOn(port, home, extraEnv, existingHome, options) {
  const base = 'http://127.0.0.1:' + port + '/channels/t';  // not localhost: fetch can try ::1 and stop there
  // Tests that restart a relay check what Bring back does, so the next relay brings nothing back by
  // itself unless a test asks with RELAY_RESUME: '1' (relay/test/restart.test.ts). Nor does it start its own
  // Lead on the room's channel unless a test asks with RELAY_LEAD: '1' (relay/test/lead-at-start.test.ts), nor its PM unless a test asks with RELAY_PM_SEAT: '1' (relay/test/pm-seat.test.ts). A session files a ticket itself, not as a proposal to the PM, unless a test asks with RELAY_PROPOSALS: '1' (relay/test/proposals.test.ts). Nothing asks gh about
  // PR comments unless a test sets RELAY_REVIEW_POLL_SECONDS (relay/test/pr-comments.test.ts), nor about
  // PR states for the chat board unless a test sets RELAY_CHAT_POLL_SECONDS (relay/test/chat.test.ts), nor git
  // about origin's main unless a test sets RELAY_MAIN_POLL_SECONDS (relay/test/main-moves.test.ts), nor about
  // PR checks, so reviews do not wait for a pipeline, unless a test sets RELAY_PIPELINE_POLL_SECONDS (relay/test/pipeline.test.ts).
  // Nothing types the Lead's regular check unless a test sets RELAY_LEAD_CHECK_MS (relay/test/lead-check.test.ts).
  // The fake claude sends no hooks, so the check that a told session started waits an hour unless a test
  // sets RELAY_TOLD_CHECK_MS (relay/test/told-stuck-relay.test.ts). For the same reason, a second note does not
  // wait for a turn after the first unless a test sets RELAY_TOLD_HOLD_MS (relay/test/told-stuck.test.ts).
  // The supervisor runs no rollback check, and so no git of its own, unless a test sets RELAY_ROLLBACK: '1'
  // (relay/test/rollback.test.ts), as an office session's shell does.
  // The relay runs on Bun, the bun on PATH (BUN, below), as bun run office starts it. A relay that says it runs on
  // anything else fails the test.
  // HOST is set here, so a HOST of your own (0.0.0.0, say) cannot move it off the address the test checks.
  // Nor does the room of the shell that runs the test reach the relay: see withoutRoom.
  const env = { ...withoutRoom(shellOptions(process.env)), HOME: home, HOST: '127.0.0.1', PORT: String(port), RELAY_KEY: 'test-key-for-the-relay-tests', RELAY_TERMINAL: '1', RELAY_RESUME: '0', RELAY_START_CHECK_REMOTE: '0', RELAY_HOST_PROC_DIR: QUIET_HOST, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', RELAY_LEAD: '0', RELAY_PM_SEAT: '0', RELAY_PROPOSALS: '0', RELAY_MANAGER_SEAT: '0', RELAY_ROLLBACK: '0', RELAY_REVIEW_POLL_SECONDS: '0', RELAY_CHAT_POLL_SECONDS: '0', RELAY_MAIN_POLL_SECONDS: '0', RELAY_MAIN_CI_POLL_SECONDS: '0', RELAY_PIPELINE_POLL_SECONDS: '0', RELAY_GH_FRESH_MS: '0', RELAY_LEAD_CHECK_MS: '0', RELAY_TOLD_CHECK_MS: '3600000', RELAY_TOLD_HOLD_MS: '1', CLAUDE_CMD: path.join(import.meta.dirname, 'fake-claude.sh'), RELAY_NEEDS_SKILLS: '0', RELAY_NEEDS_PUSH: '0', RELAY_TEST_SETTLED: '1', RELAY_EXIT_WITH_STDIN: '1', ...(extraEnv || {}) };
  let output = '', stopping = false;
  let lineBuffer = '';
  const happened = new Map<string, number>(), taken = new Map<string, number>(), waiting: { what: string, wake: () => void }[] = [];
  const takeSettled = () => {
    const lines = lineBuffer.split('\n'); lineBuffer = lines.pop() || '';
    for (const l of lines) { const m = /^SETTLED (.+)$/.exec(l); if (m) happened.set(m[1], (happened.get(m[1]) || 0) + 1); }
    for (const w of [...waiting]) w.wake();
  };
  const settled = (what: string, options: { limit?: number, fresh?: boolean } = {}) => new Promise<void>((resolve, reject) => {
    if (options.fresh) taken.set(what, happened.get(what) || 0);
    const wake = () => {
      if ((happened.get(what) || 0) <= (taken.get(what) || 0)) return;
      taken.set(what, (taken.get(what) || 0) + 1);
      done(); resolve();
    };
    const entry = { what, wake };
    const limit = AbortSignal.timeout(options.limit || 60000);
    const late = () => { done(); reject(new Error('Timed out waiting for the settled event "' + what + '". The relay settled: ' + ([...happened.keys()].join(', ') || 'nothing') + '.')); };
    const done = () => { limit.removeEventListener('abort', late); waiting.splice(waiting.indexOf(entry), 1); };
    limit.addEventListener('abort', late);
    waiting.push(entry); wake();
  });
  const settledUntil = async (what: string, check: () => any, label: string, options: { limit?: number } = {}) => {
    for (;;) {
      const v = await check();
      if (v) return v;
      await settled(what, options).catch((e) => { throw new Error('Timed out waiting for ' + label + '. ' + e.message); });
    }
  };
  // options.root runs a copy of the relay from another folder (relay/test/rollback.test.ts).
  if (options && options.root && !fs.existsSync(path.join(options.root, 'node_modules'))) fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(options.root, 'node_modules'), 'dir');
  // Bun does not read --require from NODE_OPTIONS, so a test that preloads a file into the relay (count-saves.js,
  // coarse-clock.js) has it preloaded with BUN_OPTIONS=--preload.
  const preloads = [...String(env.NODE_OPTIONS || '').matchAll(/--(?:require|import)[= ](\S+)/g)].map((m) => '--preload ' + m[1]);
  if (preloads.length) env.BUN_OPTIONS = [env.BUN_OPTIONS, ...preloads].filter(Boolean).join(' ');
  const child = spawn(bun(), ['relay/server.ts'], { cwd: (options && options.root) || ROOT, env, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => {});
  child.stdout.on('data', (d) => { output += d; lineBuffer += d; takeSettled(); }); child.stderr.on('data', (d) => { output += d; });
  // A relay that ends when no test stopped it is the first thing to know when a later request fails.
  child.on('exit', (code, signal) => { if (!stopping) process.stderr.write('The test relay on port ' + port + ' ended by itself (' + (signal || 'code ' + code) + '). It said:\n' + output + '\n'); });
  // No request waits forever: a relay that stopped answering fails the test, and does not hang it.
  const call = async (method, p, body?, headers?) => {
    const r = await send(base + p, { method, headers: { ...(headers || { Authorization: 'Bearer test-key-for-the-relay-tests' }), 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
    return { status: r.status, body: await r.json() };
  };
  const health = () => send('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
  const ours = async () => (child.exitCode !== null || child.signalCode ? 'gone' : output.includes('Relay on http://127.0.0.1:' + port) && await health());
  const up = await until(ours, 'the relay', 300).catch((e) => { stopping = true; child.kill(); throw e; });  // the test has no R.stop yet, and a live child keeps the file from exiting
  const on = /^Relay on http:\/\/127\.0\.0\.1:\d+, on (\w+)/m.exec(output);
  if (up !== 'gone' && !(on && on[1] === 'Bun')) { stopping = true; child.kill(); throw new Error('The test relay runs on ' + (on ? on[1] : 'something else') + ', not Bun. It said:\n' + output); }
  if (up === 'gone') {
    stopping = true;
    const e: any = new Error('The test relay ended before it started. It said:\n' + output);
    e.portTaken = /already in use/.test(output);
    throw e;
  }
  // The relay prints that it listens before it has connected to the session host and taken its sessions
  // back, and until then it refuses new sessions (no_host). So a test starts once that is done.
  // A relay with no sessions, or a random key, says nothing of that, and is ready as it is.
  if (env.RELAY_TERMINAL === '1' && env.RELAY_KEY) {
    const back = async () => { try { const r = await send('http://127.0.0.1:' + port + '/health', { headers: { Authorization: 'Bearer ' + env.RELAY_KEY }, signal: AbortSignal.timeout(5000) }); const b = await r.json(); return !b.restore || b.restore.done; } catch (e) { return false; } };
    await until(back, 'the relay to take its sessions back', 300)
      .catch((e) => { stopping = true; child.kill(); throw e; });
  }
  // The relay starts a PR's first review by itself (relay/reviews.ts). Before T-54 only the page did, and
  // no test opens a page, so a test gets that only when it asks with autoReview (relay/test/auto-review.test.ts).
  if (env.RELAY_TERMINAL === '1' && !(options && options.autoReview)) await call('POST', '/reviews', { auto: false });
  // The mechanic is on in a new room (ticket 1828). A test relay starts with it off, so it moves no task a test did not ask it to, unless the test asks with mechanic.
  if (env.RELAY_TERMINAL === '1' && !(options && options.mechanic)) await call('POST', '/settings', { values: { mechanic: false } });
  const screen = async (id, ms?) => {  // what a page that opens this session now sees in ms (300) of reading
    const ctl = new AbortController();
    const r = await send(base + '/terminals/' + id + '/stream', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' }, signal: ctl.signal });
    let text = '';
    const reader = r.body.getReader(), dec = new TextDecoder();
    setTimeout(() => ctl.abort(), ms || 300);
    try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch (e) { /* cut off on purpose */ }
    return [...text.matchAll(/event: out\ndata: "([^"]+)"/g)].map((m) => Buffer.from(m[1], 'base64').toString()).join('');
  };
  const hook = (event) => call('POST', '/commands', { action: 'hook', wait: false, event });
  // A refused start fails here with the relay's reason, not later as an undefined id (T-188).
  const start = async (body) => {
    const r = await call('POST', '/terminals', body);
    if (r.status !== 201) throw new Error('The relay refused to start the session: ' + r.status + ' ' + r.body.error + ': ' + r.body.message);
    return r.body;
  };
  // A relay that does not end on SIGTERM within 5 seconds is killed, so the test file can still end.
  const kill = async () => {
    stopping = true;
    if (child.exitCode !== null || child.signalCode) return;
    const ended = new Promise<any>((r) => child.once('exit', r));
    child.kill('SIGTERM');
    const late = setTimeout(() => child.kill('SIGKILL'), 5000);
    await ended; clearTimeout(late);
  };
  // Two relays can share a home (a restart, or a second relay on the same files). Removing the home
  // first stops every relay still on it, so none is writing while the folder goes, and a cleanup that
  // fails cannot leave a relay alive that keeps the test file from ending (T-184).
  const remove = async () => {
    const live = onHome.get(home) || new Set();
    await Promise.allSettled([...live].map((k) => k()));
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  };
  const stop = async () => { try { await kill(); } finally { if (!existingHome) await remove(); } };
  if (!onHome.has(home)) onHome.set(home, new Set());
  onHome.get(home).add(kill);
  child.once('exit', () => onHome.get(home).delete(kill));
  return { call, home, port, base, screen, hook, settled, settledUntil, start, kill, stop, remove, health, child, output: () => output };
}
// A session's token never appears in the API, so the fake writes it to a file in the relay's home
// (relay/test/fake-claude.sh), one line per start: session id, pid, token. Only homes this test file
// made are read, and only sessions still running count, so parallel runs never see each other's.
// A session started with another's old id shares that id, so there can be several.
const homes = new Set<string>();
const onHome = new Map();  // home -> the kill of each relay started on it
function alive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function sessionTokens(sessionId) {
  const lines = [...homes].flatMap((home) => { try { return fs.readFileSync(path.join(home, '.fake-claude-tokens'), 'utf8').split('\n'); } catch (e) { return []; } });
  const tokens = lines.map((l) => l.split(' ')).filter(([id, pid, token]) => id === sessionId && token && alive(Number(pid))).map((x) => x[2]);
  return [...new Set(tokens)];
}
// The newest, since the session a test just started is the last line. An older one's pid can look alive
// while it ends, or once the system gives that pid to another process, on a busy machine (T-154).
function sessionToken(sessionId) {
  const token = sessionTokens(sessionId).pop();
  if (!token) throw new Error('No token found for session ' + sessionId);
  return token;
}
// The push of a Dev's new commit as the PR's head, from a task's own checkout. The push hold (relay/push-hold.ts) refuses a push
// there once a merge verdict is marked, and a test cannot know whether the relay wrote the mark yet, so the push skips the
// hook. A test of the hold itself pushes with plain git.
const pushHead = (wt, origin, n?) => {
  const sh = (...a) => execFileSync('git', a, { cwd: wt, encoding: 'utf8' }).trim();
  sh('push', '-qf', '--no-verify', origin, 'HEAD:refs/pull/' + (n || 7) + '/head');
};
// Replaces the fake gh's answers.json whole. A write in place truncates first, so a fake gh call that begins in the gap reads an empty file;
// a rename never shows a half file.
function writeAnswers(dir, json) {
  const next = path.join(dir, 'answers.json.' + process.pid + '.next');
  fs.writeFileSync(next, json);
  fs.renameSync(next, path.join(dir, 'answers.json'));
}
export { loadOf, waitTries, writeWhole, editFakeGitHub, writeAnswers, pushHead, relay, skillsHome, withoutRoom, makeRepo, removeDir, sleep, until, sessionToken, sessionTokens, bun, node, runAsync, ROOT };
