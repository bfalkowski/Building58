// The context receipt (relay/receipt.ts): each part of what a session was given, by size and hash and never by
// text, how it was delivered and whether it loaded. Unit tests for the parts and the file, and one run of a real
// relay: a Dev started from a task has a receipt with its brief parts, skills, CLAUDE.md and settings, the parts
// are marked loaded once the brief is delivered, and a session's own token cannot read it.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sessionToken } from './helpers.ts';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-receipt-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const receipt = await import('../receipt.ts');
const tasks = await import('../tasks.ts');
const skills = await import('../skills.ts');
const lessons = await import('../lessons.ts');

const TEXT = 'the-text-no-receipt-may-hold-7f3a';

test('a part holds its size and hash and none of its text', () => {
  const p = receipt.part('brief', 'ticket', TEXT + ' and more', 'typed');
  assert.strictEqual(p.bytes, Buffer.byteLength(TEXT + ' and more'));
  assert.match(p.sha256, /^[0-9a-f]{64}$/);
  assert.strictEqual(p.sha256, receipt.sha(TEXT + ' and more'));
  assert.notStrictEqual(p.sha256, receipt.sha(TEXT), 'another text has another hash');
  assert.strictEqual(p.loaded, true);
  assert.strictEqual(p.why, null);
  assert.ok(!JSON.stringify(p).includes('the-text'), 'no text in the part');
});

test('a file part holds the size and hash of the file, and a file that is not there is marked not loaded', () => {
  const file = path.join(home, 'CLAUDE.md');
  fs.writeFileSync(file, TEXT);
  const ok = receipt.filePart('claude-md', 'CLAUDE.md', file);
  assert.deepStrictEqual([ok.bytes, ok.sha256, ok.how, ok.loaded], [TEXT.length, receipt.sha(TEXT), 'file', true]);
  const gone = receipt.filePart('claude-md', 'CLAUDE.md', path.join(home, 'nope.md'));
  assert.strictEqual(gone.loaded, false);
  assert.match(gone.why, /could not be read/);
  const none = receipt.filePart('skill', 'x:y', null);
  assert.strictEqual(none.loaded, false);
  assert.match(none.why, /no file was found/);
});

test('a receipt is kept in the state folder with each part, marks a part that did not load, and holds no text', () => {
  const id = 'aaaaaaaa-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'dev', model: 'opus', claudeVersion: '2.1.330', parts: [receipt.part('settings', 'settings', TEXT, 'settings'), receipt.filePart('claude-md', 'CLAUDE.md', path.join(home, 'nope.md'))] });
  receipt.add(id, [receipt.part('brief', 'ticket', TEXT + ' brief', 'typed', false, 'not delivered yet'), receipt.part('lesson', 'L-1', 'L-1 ' + TEXT, 'typed', false, 'not delivered yet')]);
  let r = receipt.read(id);
  assert.strictEqual(r.model, 'opus');
  assert.strictEqual(r.claudeVersion, '2.1.330');
  assert.deepStrictEqual(r.parts.map((p) => p.kind + ':' + p.name + ':' + p.loaded), ['settings:settings:true', 'claude-md:CLAUDE.md:false', 'brief:ticket:false', 'lesson:L-1:false']);
  receipt.delivered(id, true);
  r = receipt.read(id);
  assert.deepStrictEqual(r.parts.map((p) => p.loaded), [true, false, true, true], 'delivery loads the typed parts, and not the missing CLAUDE.md');
  assert.ok(r.parts.every((p) => !p.loaded ? p.why : p.why === null));
  const onDisk = fs.readFileSync(receipt.fileOf(id), 'utf8');
  assert.ok(!onDisk.includes(TEXT), 'the file on disk holds no text');
  assert.ok(receipt.fileOf(id).startsWith(path.join(home, 'receipts')), 'in the state folder');
  receipt.delivered(id, false, 'the session ended first');
  assert.deepStrictEqual(receipt.read(id).parts.filter((p) => p.how === 'typed').map((p) => p.why), ['the session ended first', 'the session ended first']);
});

test('a resumed session keeps its receipt, its model and what it was given, and a part with the same kind and name is replaced', () => {
  const id = 'bbbbbbbb-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'dev', model: 'sonnet', claudeVersion: '2.1.330', parts: [receipt.part('settings', 'settings', 'one', 'settings')] });
  receipt.begin(id, { role: 'dev', model: null, claudeVersion: '2.1.331', parts: [receipt.part('settings', 'settings', 'two', 'settings')] });
  const r = receipt.read(id);
  assert.strictEqual(r.model, 'sonnet');
  assert.strictEqual(r.claudeVersion, '2.1.331');
  assert.strictEqual(r.parts.length, 1);
  assert.strictEqual(r.parts[0].sha256, receipt.sha('two'));
  assert.strictEqual(receipt.read('cccccccc-no-such-session'), null);
  assert.strictEqual(receipt.add('cccccccc-no-such-session', []), null);
});

test('a resumed session whose Claude Code version is not known yet keeps the version it had', () => {
  const id = 'ffffffff-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'dev', model: 'opus', claudeVersion: '2.1.330', parts: [] });
  receipt.begin(id, { role: 'dev', model: 'opus', claudeVersion: null, parts: [] });
  assert.strictEqual(receipt.read(id).claudeVersion, '2.1.330');
});

test('the Claude Code version is filled in when the first read of it ends after the session started, and never replaces one that is known', () => {
  const id = 'dddddddd-1111-2222-3333-444444444444';
  receipt.begin(id, { role: 'dev', model: 'opus', claudeVersion: null, parts: [] });
  assert.strictEqual(receipt.read(id).claudeVersion, null);
  receipt.version(id, '2.1.330');
  assert.strictEqual(receipt.read(id).claudeVersion, '2.1.330');
  assert.strictEqual(receipt.version(id, '9.9.9'), null);
  assert.strictEqual(receipt.read(id).claudeVersion, '2.1.330');
  assert.strictEqual(receipt.version('eeeeeeee-no-such-session', '1.0.0'), null);
});

test('once() waits for the first read of the Claude Code version, and answers null when there is none', async () => {
  const version = await import('../claude-version.ts');
  const got = await version.once();
  assert.ok(got === null || /^\d+\.\d+\.\d+$/.test(got.version));
});

test('the Dev brief names each of its parts, and the parts are what the brief says', () => {
  const worktree = path.join(import.meta.dirname, '..', '..');
  const task = { title: 'A title', worktree, branch: 'task/a-title', base: 'main', ticket: '999', brief: TEXT };
  lessons.add({ text: 'Receipt lesson text for the sink.', tier: 'rule', roles: ['dev'] }, true);
  const sink = [];
  process.env.RELAY_LESSONS = '1';
  let text;
  try { const made = tasks.briefing(task, sink); text = made.rules + ' ' + made.typed; } finally { delete process.env.RELAY_LESSONS; }
  assert.ok(sink.length > 8, 'many parts');
  for (const x of sink.filter((y) => y.kind === 'brief')) assert.ok(text.includes(x.text.trim()), x.name + ' is in the brief');
  assert.ok(sink.some((x) => x.kind === 'brief' && x.name === 'ticket' && x.how === 'typed' && x.text.includes(TEXT)));
  assert.deepStrictEqual(sink.filter((x) => x.how === 'typed').map((x) => x.name).sort(), ['task', 'ticket'], 'only the first step, title and text are typed; the rest goes in the flag');
  assert.ok(sink.filter((x) => x.how !== 'typed').every((x) => x.how === 'flag'));
  const lesson = sink.find((x) => x.kind === 'lesson');
  assert.ok(lesson && /^L-\d+ /.test(lesson.text) && text.includes(lesson.text.split(' ').slice(1).join(' ').replace(/\.$/, '')), 'a lesson is a part of its own, by id');
  assert.strictEqual(new Set(sink.map((x) => x.kind + x.name)).size, sink.length, 'no part twice');
});

test('a skill the role is told to use but that is not installed is named, with no file', () => {
  const got = skills.named('dev');
  assert.ok(got.length > 3);
  const missing = got.filter((k) => !k.installed);
  for (const k of missing) assert.strictEqual(k.file, null);
  assert.ok(got.every((k) => typeof k.name === 'string' && (k.installed === (k.file !== null))));
});

test('a Dev started from a task has a receipt: its brief parts load once delivered, and its own token cannot read it', async (t) => {
  const R = await relay(), repo = makeRepo(R.home);
  t.after(R.stop);
  fs.writeFileSync(path.join(repo, 'CLAUDE.md'), TEXT + ' rules');
  execFileSync('git', ['add', '.'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'rules'], { cwd: repo });
  const task = (await R.call('POST', '/tasks', { title: 'Receipt run', brief: TEXT, repo })).body.task;
  const id = task.worker.terminal;
  await until(async () => /GOT\[[^\]\r\n]*\]/.test(await R.screen(id)), 'the brief to be typed');
  const sessionId = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === id).sessionId;
  assert.strictEqual((await R.call('GET', '/terminals/' + id + '/receipt')).body.receipt.parts.find((p) => p.how === 'typed').loaded, false, 'typed is not loaded until a turn begins');
  assert.ok((await R.call('GET', '/terminals/' + id + '/receipt')).body.receipt.parts.filter((p) => p.how === 'flag').every((p) => p.loaded), 'the flag goes in at the start');
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sessionId.slice(0, 12) });
  await until(async () => (await R.call('GET', '/tasks/' + task.id)).body.task.briefed === true, 'the brief to be in');
  const got = await R.call('GET', '/terminals/' + id + '/receipt');
  assert.strictEqual(got.status, 200);
  const r = got.body.receipt;
  assert.strictEqual(r.role, 'dev');
  assert.ok(r.model);
  await until(async () => (await R.call('GET', '/terminals/' + id + '/receipt')).body.receipt.claudeVersion === '2.1.330', 'the Claude Code version');
  const by = (kind) => r.parts.filter((p) => p.kind === kind);
  assert.strictEqual(by('settings').length, 1);
  assert.strictEqual(by('settings')[0].how, 'settings');
  assert.deepStrictEqual([by('claude-md')[0].bytes, by('claude-md')[0].loaded, by('claude-md')[0].how], [(TEXT + ' rules').length, true, 'file']);
  assert.strictEqual(by('claude-md')[0].sha256, receipt.sha(TEXT + ' rules'));
  assert.ok(by('brief').length > 8 && by('brief').every((p) => ['typed', 'flag'].includes(p.how) && p.loaded && p.bytes > 0 && /^[0-9a-f]{64}$/.test(p.sha256)), 'each brief part is typed or in the flag, and loaded');
  assert.deepStrictEqual(by('brief').filter((p) => p.how === 'typed').map((p) => p.name).sort(), ['task', 'ticket']);
  assert.ok(by('skill').length > 0 && by('skill').every((p) => p.how === 'file'));
  assert.strictEqual(r.parts.filter((p) => !p.loaded).every((p) => p.why), true, 'a part that did not load says why');
  assert.ok(!JSON.stringify(got.body).includes(TEXT), 'no text in what the route answers');
  assert.ok(!fs.readFileSync(path.join(R.home, '.office-world', 'receipts', r.sessionId + '.json'), 'utf8').includes(TEXT), 'none on disk');
  const token = sessionToken(r.sessionId);
  const own = await fetch(R.base + '/terminals/' + id + '/receipt', { headers: { 'X-Office-Token': token } });
  assert.strictEqual(own.status, 401, 'a session\'s token does not read a receipt');
  assert.strictEqual((await R.call('GET', '/terminals/aaaaaaaaaaaa/receipt')).status, 404);
});

test('a receipt that cannot be written is logged, and does not stop the session from starting', () => {
  const was = process.env.RELAY_STATE_DIR, lines = [], log = console.error;
  const blocked = fs.mkdtempSync(path.join(os.tmpdir(), 'office-receipt-blocked-'));
  fs.writeFileSync(path.join(blocked, 'receipts'), 'a file where the folder should be');
  process.env.RELAY_STATE_DIR = blocked;
  console.error = (m) => lines.push(m);
  try {
    assert.doesNotThrow(() => receipt.begin('ffffffff-1111-2222-3333-444444444444', { role: 'dev', model: null, claudeVersion: null, parts: [] }));
  } finally { console.error = log; process.env.RELAY_STATE_DIR = was; fs.rmSync(blocked, { recursive: true, force: true }); }
  assert.match(lines.join('\n'), /Could not keep the receipt/);
});
