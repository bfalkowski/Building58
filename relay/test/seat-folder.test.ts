// The manager and the security officer start outside the relay's own folder (relay/seat-folder.ts), and
// their settings deny Edit and Write under it. The briefs name the commands by full path, so they run from there.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, until, makeRepo } from './helpers.ts';
import * as seat from '../seat-folder.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const CHANNEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'office', 'world.json'), 'utf8')).channel;

function walls(out) {
  const m = /--settings (\{.*\})\s*$/m.exec(out.replace(/\r/g, ''));
  assert.ok(m, 'the settings are on the command line: ' + out.slice(0, 300));
  return JSON.parse(m[1]);
}

async function seen(R, id) {
  const ctl = new AbortController();
  const r = await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + '/terminals/' + id + '/stream', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' }, signal: ctl.signal });
  let text = '';
  const reader = r.body.getReader(), dec = new TextDecoder();
  setTimeout(() => ctl.abort(), 300);
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value); } } catch (e) { /* cut off on purpose */ }
  return [...text.matchAll(/event: out\ndata: "([^"]+)"/g)].map((m) => Buffer.from(m[1], 'base64').toString()).join('');
}

test('a Dev and a reviewer may not touch the files where a typed brief waits, and the acceptance runner is walled like the manager (ticket 1588)', () => {
  for (const role of ['dev', 'reviewer']) {
    for (const file of ['sessions.json', 'deliveries.json']) for (const tool of ['Read', 'Edit', 'Write']) assert.ok(seat.deny(role).some((r) => r.startsWith(tool + '(') && r.endsWith('/' + file + ')')), role + ' ' + tool + ' ' + file);
  }
  assert.ok(seat.deny('acceptance').includes('Edit(/' + ROOT + '/**)'), 'the runner cannot edit the relay\'s folder');
  assert.ok(seat.deny('acceptance').some((r) => r.startsWith('Read(') && r.includes('/acceptance/**')), 'nor read the other scenarios');
  assert.deepStrictEqual(seat.deny('pm'), [], 'a role with no walls stays free');
});

test('only the watching roles get a deny rule, for Edit and Write under the relay\'s folder', () => {
  assert.deepStrictEqual(seat.deny('dev').filter((r) => !/\/acceptance\/\*\*|\/(sessions|deliveries)\.json\)$/.test(r)), ['AskUserQuestion']);
  assert.deepStrictEqual(seat.deny(null), []);
  for (const role of ['manager', 'security', 'lead']) {
    const rules = seat.deny(role);
    assert.ok(rules.includes('Edit(/' + ROOT + '/**)') && rules.includes('Write(/' + ROOT + '/**)'), rules.join(' '));
  }
});

test('the security officer starts outside the relay\'s folder, with the wall, and the briefed commands run from there', async (t) => {
  const R = await relay({ RELAY_SECURITY_GRACE_MS: '60000' });
  t.after(() => R.stop());
  const asked = await R.call('POST', '/officers/security/ask', {});
  assert.strictEqual(asked.status, 201, JSON.stringify(asked.body));
  const officer = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === asked.body.terminal);
  assert.ok(!officer.cwd.startsWith(ROOT + path.sep) && officer.cwd !== ROOT, officer.cwd);
  const screen = await until(async () => { const s = await R.screen(officer.id); return /GOT\[You are the security officer[^\]\r\n]*\]/.test(s) && /--settings/.test(s) && s; }, 'the start');
  assert.match(screen, new RegExp('start folder: ' + officer.cwd.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  const settings = walls(screen);
  assert.ok(settings.statusLine, 'the status line stays');
  assert.ok(settings.permissions.deny.includes('Edit(/' + ROOT + '/**)'));
  assert.ok(settings.permissions.deny.includes('Write(/' + ROOT + '/**)'));
  const brief = screen.match(/GOT\[(You are the security officer[^\]\r\n]*)\]/)[1];
  assert.ok(brief.includes('In ' + ROOT + ', read CLAUDE.md and article 7 of docs/constitution.md'), 'the folder of the files it reads');
  assert.ok(fs.existsSync(path.join(ROOT, 'relay', 'ticket.ts')) && brief.includes(path.join(ROOT, 'relay', 'ticket.ts')), 'the command is a full path');
});

test('the manager starts outside the relay\'s folder, with the wall, and its commands are full paths', async (t) => {
  const R = await relay({ RELAY_MANAGER_SEAT: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const list = async () => (await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + '/terminals', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } }).then((r) => r.json())).terminals.filter((x) => x.role === 'manager' && x.running);
  const [manager] = await until(async () => { const l = await list(); return l.length && l; }, 'a manager');
  assert.ok(!manager.cwd.startsWith(ROOT + path.sep) && manager.cwd !== ROOT, manager.cwd);
  assert.ok(fs.statSync(manager.cwd).isDirectory(), 'it is a folder that exists');
  const screen = await until(async () => { const s = await seen(R, manager.id); return /--settings/.test(s) && /GOT\[You are the manager[^\]]*\]/.test(s) && s; }, 'the start');
  assert.ok(walls(screen).permissions.deny.includes('Edit(/' + ROOT + '/**)'));
  assert.ok(!/ node relay\//.test(screen), 'no command relative to the relay\'s folder');
});

test('the Lead starts outside the relay\'s folder, with the wall, and keeps a repo folder that is elsewhere', async (t) => {
  assert.strictEqual(seat.outside('lead', '/tmp'), '/tmp');
  const R = await relay({ RELAY_RESUME: '1', RELAY_LEAD: '1' });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const list = async () => (await fetch('http://127.0.0.1:' + R.port + '/channels/' + CHANNEL + '/terminals', { headers: { Authorization: 'Bearer test-key-for-the-relay-tests' } }).then((r) => r.json())).terminals.filter((x) => x.lead && x.running);
  const [lead] = await until(async () => { const l = await list(); return l.length && l; }, 'a Lead');
  assert.ok(!lead.cwd.startsWith(ROOT + path.sep) && lead.cwd !== ROOT, lead.cwd);
  const screen = await until(async () => { const s = await seen(R, lead.id); return /--settings/.test(s) && /GOT\[You are the Lead[^\]]*\]/.test(s) && s; }, 'the start');
  const settings = walls(screen);
  assert.ok(settings.statusLine, 'the status line stays');
  assert.ok(settings.permissions.deny.includes('Edit(/' + ROOT + '/**)'));
  assert.ok(settings.permissions.deny.includes('Write(/' + ROOT + '/**)'));
  assert.ok(!/ node relay\//.test(screen) && !/ bun relay\//.test(screen), 'no command relative to the relay\'s folder');
});

test('a Dev started through the relay gets the walls of its checkout in its settings: the main checkout is denied, its own is not', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '3' });
  t.after(() => R.stop());
  const repo = fs.realpathSync(makeRepo(R.home));
  const made = await R.call('POST', '/tasks', { title: 'Build it', repo });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  const dev = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === made.body.task.owner.terminal);
  const mine = fs.realpathSync(dev.cwd);
  assert.notStrictEqual(mine, repo, 'the Dev works in a checkout of its own');
  const screen = await until(async () => { const s = await R.screen(dev.id); return /--settings/.test(s) && /GOT\[/.test(s) && s; }, 'the start');
  const rules = walls(screen).permissions.deny;
  for (const tool of ['Edit', 'Write']) assert.ok(rules.includes(tool + '(/' + repo + '/**)'), 'the main checkout is denied for ' + tool + ': ' + rules.join(' '));
  assert.ok(rules.includes('Read(/' + repo + '/.env)'));
  assert.ok(!rules.some((r) => r.includes(mine)), 'its own checkout stays open: ' + rules.join(' '));
  const pre = walls(screen).hooks.PreToolUse.filter((h) => h.hooks.some((x) => x.command.includes('pr-gate.ts') && !x.async));
  assert.strictEqual(pre.length, 1, 'the first gh pr create gate is in the Dev\'s own settings');
});

test('a reviewer\'s settings deny the Edit and Write tools everywhere', () => {
  assert.deepStrictEqual(seat.deny('reviewer', '/tmp').slice(0, 3), ['Edit', 'Write', 'AskUserQuestion']);
});

test('a Dev\'s settings deny the main checkout, the other checkouts and the main .env, and leave its own checkout open', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    const main = path.join(base, 'main'), mine = path.join(base, 'wt', 'mine'), other = path.join(base, 'wt', 'other');
    fs.mkdirSync(main);
    git(main, 'init', '-q'); git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
    git(main, 'worktree', 'add', '-q', '-b', 'a', mine);
    git(main, 'worktree', 'add', '-q', '-b', 'b', other);
    const rules = seat.deny('dev', mine);
    for (const tool of ['Edit', 'Write']) {
      assert.ok(rules.includes(tool + '(/' + main + '/**)'), 'main: ' + rules.join(' '));
      assert.ok(rules.includes(tool + '(/' + other + '/**)'), 'other: ' + rules.join(' '));
    }
    assert.ok(rules.includes('Read(/' + main + '/.env)'));
    assert.ok(!rules.some((r) => r.includes(mine)), 'its own checkout stays open: ' + rules.join(' '));
    const later = path.join(base, 'wt', 'later');
    git(main, 'worktree', 'add', '-q', '-b', 'c', later);
    assert.ok(seat.deny('dev', mine).includes('Edit(/' + later + '/**)'), 'a checkout made before the start is covered');
    assert.deepStrictEqual(seat.deny('dev', base), seat.deny('dev'), 'outside a repo there is nothing to name but the hidden scenarios');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a Dev whose checkout is inside the main one keeps it open and still loses the .env', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git(base, 'init', '-q'); git(base, 'commit', '-q', '--allow-empty', '-m', 'x');
    const mine = path.join(base, '.worktrees', 'mine');
    git(base, 'worktree', 'add', '-q', '-b', 'a', mine);
    const rules = seat.deny('dev', mine);
    assert.deepStrictEqual(rules.filter((r) => !/\/acceptance\/\*\*|\/(sessions|deliveries)\.json\)$/.test(r)), ['Read(/' + base + '/.env)', 'AskUserQuestion']);
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

function repoWith(base) {
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  const main = path.join(base, 'main'), mine = path.join(base, 'wt', 'mine'), live = path.join(base, 'wt', 'live'), gone = path.join(base, 'wt', 'gone');
  fs.mkdirSync(main);
  git(main, 'init', '-q'); git(main, 'commit', '-q', '--allow-empty', '-m', 'x');
  for (const [b, p] of [['a', mine], ['b', live], ['c', gone]]) git(main, 'worktree', 'add', '-q', '-b', b, p);
  fs.rmSync(gone, { recursive: true, force: true });
  return { git, main, mine, live, gone };
}

test('a Dev gets no rule for a checkout git marks prunable, and still one for a live checkout', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    const { git, main, mine, live, gone } = repoWith(base);
    assert.match(git(main, 'worktree', 'list', '--porcelain'), /prunable/);
    const rules = seat.deny('dev', mine);
    assert.ok(rules.includes('Edit(/' + live + '/**)'), 'the live checkout is walled: ' + rules.join(' '));
    assert.ok(!rules.some((r) => r.includes(gone)), 'the prunable one is not: ' + rules.join(' '));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a prune at start removes only the checkouts whose folder is gone', async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    const { git, main, mine, live, gone } = repoWith(base);
    const { pruneGone } = await import('../prune-checkouts.ts');
    await pruneGone([main, main, path.join(base, 'nowhere')]);
    const list = git(main, 'worktree', 'list', '--porcelain');
    assert.ok(!list.includes(gone) && !/prunable/.test(list), list);
    assert.ok(list.includes(mine) && list.includes(live), list);
    assert.ok(fs.existsSync(live));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a Dev that starts where git cannot list the checkouts gets a log line naming the folder, and no walls', (t) => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  const lines = [];
  t.mock.method(console, 'error', (m) => lines.push(String(m)));
  try {
    assert.deepStrictEqual(seat.deny('dev', base).filter((r) => !/\/acceptance\/\*\*|\/(sessions|deliveries)\.json\)$/.test(r)), ['AskUserQuestion']);
    assert.ok(lines.some((l) => l.includes(base) && l.includes('git worktree list')), lines.join('\n'));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('a repo that hangs in a prune is logged and does not delay the next repo', async () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    fs.mkdirSync(path.join(base, 'a')); fs.mkdirSync(path.join(base, 'b'));
    const hung = repoWith(path.join(base, 'a')), next = repoWith(path.join(base, 'b'));
    const { pruneGone } = await import('../prune-checkouts.ts');
    const { serial } = await import('../repo-lock.ts');
    let release;
    const taken = new Promise<void>((resolve) => { release = resolve; });
    let locked;
    const gotLock = new Promise<void>((resolve) => { locked = resolve; });
    const held = serial(hung.main, () => { locked(); return taken; });
    await gotLock;
    const lines = [];
    await pruneGone([hung.main, next.main], (m) => lines.push(m), 3000);
    release();
    await held;
    assert.ok(lines.length === 1 && lines[0].includes(hung.main) && lines[0].includes('longer than'), lines.join('\n'));
    assert.ok(!/prunable/.test(next.git(next.main, 'worktree', 'list', '--porcelain')), 'the next repo was pruned');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

function withState(fn) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-trust-state-'));
  const claude = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-trust-claude-'));
  const was = { s: process.env.RELAY_STATE_DIR, c: process.env.CLAUDE_CONFIG_DIR };
  process.env.RELAY_STATE_DIR = state;
  process.env.CLAUDE_CONFIG_DIR = claude;
  try { return fn(state, claude); } finally {
    if (was.s === undefined) delete process.env.RELAY_STATE_DIR; else process.env.RELAY_STATE_DIR = was.s;
    if (was.c === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was.c;
    fs.rmSync(state, { recursive: true, force: true });
    fs.rmSync(claude, { recursive: true, force: true });
  }
}
const projects = (claude) => JSON.parse(fs.readFileSync(path.join(claude, '.claude.json'), 'utf8')).projects || {};

test('a new seat folder is marked trusted for Claude Code, so the session starts with no trust prompt', () => withState((state, claude) => {
  for (const role of ['lead', 'manager', 'security']) {
    const dir = seat.dirOf(role);
    assert.strictEqual(projects(claude)[dir].hasTrustDialogAccepted, true, role);
  }
}));

test('what Claude Code keeps for a seat folder stays, and a folder that is not a seat folder is not marked trusted', () => withState((state, claude) => {
  const dir = path.join(state, 'seats', 'lead');
  fs.writeFileSync(path.join(claude, '.claude.json'), JSON.stringify({ theme: 'dark', projects: { [dir]: { allowedTools: ['Bash'] } } }));
  seat.dirOf('lead');
  const config = JSON.parse(fs.readFileSync(path.join(claude, '.claude.json'), 'utf8'));
  assert.deepStrictEqual(config.projects[dir], { allowedTools: ['Bash'], hasTrustDialogAccepted: true });
  assert.strictEqual(config.theme, 'dark');
  for (const other of [state, path.join(state, 'seats'), path.join(state, 'worktrees', 'dev-1'), path.join(state, 'seats', '..', 'elsewhere'), '/home/node/repos/app']) {
    assert.strictEqual(seat.trust(other), false, other);
  }
  assert.deepStrictEqual(Object.keys(projects(claude)), [dir]);
}));

test('with no CLAUDE_CONFIG_DIR the trust goes to ~/.claude.json, and a config that is not JSON is left as it is', () => withState((state) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seat-trust-home-'));
  const was = { c: process.env.CLAUDE_CONFIG_DIR, h: process.env.HOME };
  delete process.env.CLAUDE_CONFIG_DIR;
  process.env.HOME = home;
  try {
    const dir = seat.dirOf('lead');
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).projects[dir].hasTrustDialogAccepted, true);
    fs.writeFileSync(path.join(home, '.claude.json'), '{ not json');
    assert.strictEqual(seat.dirOf('manager'), path.join(state, 'seats', 'manager'), 'the seat still starts');
    assert.strictEqual(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'), '{ not json');
    assert.deepStrictEqual(fs.readdirSync(home), ['.claude.json']);
  } finally {
    process.env.CLAUDE_CONFIG_DIR = was.c; process.env.HOME = was.h;
    if (was.c === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    fs.rmSync(home, { recursive: true, force: true });
  }
}));

test('a Dev gets no rule for a locked checkout whose folder is missing, and still one for a live checkout', () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'seat-dev-')));
  try {
    const { git, main, mine, live, gone } = repoWith(base);
    git(main, 'worktree', 'lock', gone);
    assert.ok(!/prunable/.test(git(main, 'worktree', 'list', '--porcelain')), 'git keeps a locked checkout, so it is not marked prunable');
    const rules = seat.deny('dev', mine);
    assert.ok(rules.includes('Edit(/' + live + '/**)'), 'the live checkout is walled: ' + rules.join(' '));
    assert.ok(!rules.some((r) => r.includes(gone)), 'the missing locked one is not: ' + rules.join(' '));
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});
