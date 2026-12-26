import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'child_process';
import { relay, makeRepo, sleep, until, ROOT } from './helpers.ts';

test('tasks', async (t) => {
  const R = await relay(), { call, screen } = R, repo = makeRepo(R.home);
  const plain = makeRepo(R.home, 'plain');
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd });
  fs.mkdirSync(path.join(repo, '.claude', 'skills', 'verify'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'skills', 'verify', 'SKILL.md'), path.join(repo, '.claude', 'skills', 'verify', 'SKILL.md'));
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'skill');
  t.after(R.stop);
  const talk = (sessionId) => R.hook({ hook_event_name: 'UserPromptSubmit', session_id: sessionId.slice(0, 12) });
  const stopAndWait = async (id) => { await call('POST', '/terminals/' + id + '/stop', {}); await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === id), 'it to stop'); };
  let task, quickId;

  await t.test('the brief says to build it, and goes in once', async () => {
    task = (await call('POST', '/tasks', { title: 'Add a radio', brief: 'Keep it small.', repo })).body.task;
    assert.strictEqual(task.briefed, false);
    const out = await until(async () => { const s = await screen(task.worker.terminal); return /GOT\[[^\]\r\n]*\]/.test(s) && s; }, 'the brief');
    assert.match(out, /build this now: Add a radio\. Keep it small\./);
    assert.doesNotMatch(out, /PR title/, 'a task with no ticket has no number to put in the title');
    // Typed raw, Claude Code reads a long brief about 1024 bytes at a time and keeps only the last piece.
    assert.match(out, /PASTED GOT\[Your task is to build this now/, 'the brief goes in as one paste');
    assert.match(out, /ticket\.ts create "Title" --body - <<'EOF'/, 'it files other work with the body on stdin (T-49)');
    assert.doesNotMatch(out, /--body "/, 'never in double quotes');
    // T-239: a change to CLAUDE.md or the constitution makes the whole PR wait on the person, so it goes elsewhere.
    assert.match(out, /leave CLAUDE\.md and docs\/constitution\.md out of this pull request/, 'the code PR stays free of the two files');
    assert.match(out, /create "CLAUDE\.md and constitution updates"/, 'the wording goes to the grouped ticket');
    assert.match(out, /ticket\.ts list first\. If a ticket in Triage or Ready has a title that starts with "CLAUDE\.md and constitution updates", that open ticket gathers these changes and you cannot edit it, so run bun \S+ticket\.ts post with its id/, 'it posts on any open grouped ticket\'s own channel, a dated one or another Dev\'s too');
    assert.match(out, /If none is open, run bun \S+ticket\.ts create "CLAUDE\.md and constitution updates"/, 'it files one only if none is open');
    assert.match(out, /starts with @Lead and names your branch and the PR/, 'it mentions the Lead, so a running Lead is told');
    assert.match(out, /cannot ship without the wording/, 'unless the code cannot ship without it');
    // Review of T-239: Already filed also answers for a started or rejected ticket, which nobody can edit.
    assert.match(out, /If it says \(started\) or \(rejected\), file the change as its own ticket titled "CLAUDE\.md and constitution updates for /, 'a started or rejected wording ticket gets a ticket of its own');
    assert.match(out, /If that post is refused because the ticket closed, file the change as its own ticket then\./, 'a refused post on a closed grouped ticket falls back to its own ticket');
    // T-296: a change to the room page or the routes is checked in a running room, with the repo's verify skill.
    assert.match(out, /use the verify skill \(\.claude\/skills\/verify\/SKILL\.md\)/, 'the brief names the verify skill');
    assert.match(fs.readFileSync(path.join(ROOT, '.claude', 'skills', 'verify', 'SKILL.md'), 'utf8'), /^---\nname: verify\n/, 'the skill the brief names is in this repo');
    await sleep(1200);
    assert.strictEqual((await call('GET', '/tasks/' + task.id)).body.task.briefed, false, 'typed is not in: no turn has begun');
    await talk(task.owner.sessionId);
    await until(async () => (await call('GET', '/tasks/' + task.id)).body.task.briefed === true, 'it to be marked');
    const briefed = (await call('GET', '/tasks/' + task.id)).body.task.history.find((x) => x.type === 'briefed');
    assert.ok(briefed && briefed.bytes >= 800, 'the room records the brief\'s size: ' + JSON.stringify(briefed));
  });
  await t.test('a long brief arrives whole, as one paste, with nothing cut (ticket 1089)', async () => {
    const filler = Array.from({ length: 520 }, (_, i) => 'Rule ' + i + ' of the long brief.').join(' ');
    assert.ok(Buffer.byteLength(filler) > 14000 && filler.length < 16000, 'the ticket text is as long as the relay takes');
    const long = (await call('POST', '/tasks', { title: 'Long brief', brief: filler, repo })).body.task;
    const out = await until(async () => { const s = await screen(long.worker.terminal, 1500); return /GOT\[[^\]\r\n]*Rule 519 of the long brief\.[^\]\r\n]*\]/.test(s) && s; }, 'the long brief');
    const got = out.match(/PASTED GOT\[([^\]\r\n]*)\]/)[1];
    assert.ok(got.includes(filler), 'the ticket text arrives whole');
    assert.ok(Buffer.byteLength(got) > 20000, 'a brief of 20000 bytes arrives: ' + Buffer.byteLength(got) + ' bytes');
    assert.match(got, /^Your task is to build this now: Long brief\./);
    assert.match(got, /Rule 519 of the long brief\..*gh pr checks --watch/, 'the steps after the ticket text arrive');
    await stopAndWait(long.worker.terminal);
  });
  await t.test('a repo with no verify skill gets a brief that does not name it', async () => {
    const other = (await call('POST', '/tasks', { title: 'No skill here', repo: plain })).body.task;
    const out = await until(async () => { const s = await screen(other.worker.terminal); return /GOT\[[^\]\r\n]*\]/.test(s) && s; }, 'the brief');
    assert.match(out, /build this now: No skill here/);
    assert.doesNotMatch(out, /verify skill/);
    await call('POST', '/terminals/' + other.worker.terminal + '/stop', {});
    await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === other.worker.terminal), 'it to stop');
  });
  await t.test('a checkout with a session in it cannot be cleaned up', async () => {
    const other = (await call('POST', '/terminals', { cwd: task.worktree })).body;
    await stopAndWait(task.worker.terminal);
    await call('POST', '/tasks/' + task.id + '/move', { to: 'done' });
    const r = await call('POST', '/tasks/' + task.id + '/clean', {});
    assert.strictEqual(r.body.error, 'in_use');
    assert.ok(fs.existsSync(task.worktree));
    await stopAndWait(other.id);
    const cleaned = await call('POST', '/tasks/' + task.id + '/clean', {});
    assert.strictEqual(cleaned.status, 200);
    assert.strictEqual(cleaned.body.snapshot, null, 'a checkout with no changes has no snapshot to name');
  });
  await t.test('Clean up names ignored files and deletes them only after a yes that covers them', async () => {
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    fs.appendFileSync(exclude, '.env\nbuild/\n');
    const one = (await call('POST', '/tasks', { title: 'Keep the env', repo })).body.task;
    const clean = (body) => call('POST', '/tasks/' + one.id + '/clean', body);
    fs.writeFileSync(path.join(one.worktree, '.env'), 'SECRET=1\n');
    await stopAndWait(one.worker.terminal);
    await call('POST', '/tasks/' + one.id + '/move', { to: 'done' });
    const asked = await clean({});
    assert.strictEqual(asked.status, 409);
    assert.strictEqual(asked.body.error, 'ignored');
    assert.deepStrictEqual(asked.body.ignored, ['.env']);
    assert.match(asked.body.message, /\.env/);
    assert.ok(fs.existsSync(path.join(one.worktree, '.env')));
    assert.strictEqual((await call('GET', '/tasks/' + one.id)).status, 200, 'the task stays');
    fs.mkdirSync(path.join(one.worktree, 'build')); fs.writeFileSync(path.join(one.worktree, 'build', 'x'), 'x');
    const again = await clean({ ignored: asked.body.ignored });  // a new one since the question
    assert.deepStrictEqual(again.body.ignored.sort(), ['.env', 'build/']);
    assert.ok(fs.existsSync(path.join(one.worktree, '.env')));
    const done = await clean({ ignored: again.body.ignored });
    assert.strictEqual(done.status, 200, JSON.stringify(done.body));
    assert.ok(!fs.existsSync(one.worktree));
  });
  await t.test('uncommitted work in a task is refused first, without asking about ignored files', async () => {
    const one = (await call('POST', '/tasks', { title: 'Has work', repo })).body.task;
    fs.writeFileSync(path.join(one.worktree, '.env'), 'SECRET=1\n');
    fs.writeFileSync(path.join(one.worktree, 'new.txt'), 'wip\n');
    await stopAndWait(one.worker.terminal);
    await call('POST', '/tasks/' + one.id + '/move', { to: 'done' });
    assert.strictEqual((await call('POST', '/tasks/' + one.id + '/clean', {})).body.error, 'dirty');
    fs.rmSync(path.join(one.worktree, 'new.txt'));
    const done = await call('POST', '/tasks/' + one.id + '/clean', { ignored: ['.env'] });
    assert.strictEqual(done.status, 200);
    assert.strictEqual(done.body.snapshot.ref, 'refs/office/wip/' + one.id, 'Clean up names where the last snapshot is');
    assert.match(done.body.snapshot.keptUntil, /^\d{4}-\d\d-\d\dT/);
    assert.strictEqual(git(repo, 'show', done.body.snapshot.ref + ':new.txt').toString(), 'wip\n', 'the file the Dev had not committed is in the snapshot');
    assert.strictEqual(git(repo, 'rev-parse', done.body.snapshot.ref).toString().trim(), done.body.snapshot.commit);
  });
  await t.test('stopping a worker before its brief does not end the relay', async () => {
    const quick = (await call('POST', '/tasks', { title: 'Stopped early', brief: 'Do this.', repo })).body.task;
    const id = quick.worker.terminal;
    await call('POST', '/terminals/' + id + '/stop', {});
    await call('POST', '/terminals/' + id + '/input', { data: 'late' }).catch(() => {});  // the write that used to end it
    await sleep(2200);
    assert.ok(await R.health(), 'the relay is still up');
    const back = await until(async () => { const g = (await call('GET', '/tasks/' + quick.id)).body.task; return !g.worker && g; }, 'the worker to go');
    assert.strictEqual(back.briefed, false);
    assert.ok(back.history.some((h) => /not delivered/.test(h.note || '')));
    quickId = quick.id;
  });
  await t.test('and Bring back starts over with the brief', async () => {
    const r = await call('POST', '/tasks/' + quickId + '/resume', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const out = await until(async () => { const s = await screen(r.body.task.worker.terminal); return /GOT\[[^\]\r\n]*\]/.test(s) && s; }, 'the brief');
    assert.match(out, /Do this\./);
    assert.doesNotMatch(out, /--resume/);
    await stopAndWait(r.body.task.worker.terminal);
  });
  await t.test('a worker that ends after its brief was typed, before a turn began, gets it again when brought back', async () => {
    const one = (await call('POST', '/tasks', { title: 'Typed only', brief: 'Do that.', repo })).body.task;
    await until(async () => (await screen(one.worker.terminal)).includes('GOT['), 'the brief');
    await stopAndWait(one.worker.terminal);
    const gone = (await call('GET', '/tasks/' + one.id)).body.task;
    assert.strictEqual(gone.briefed, false);
    assert.ok(gone.history.some((h) => /not delivered: the session ended first/.test(h.note || '')));
    const r = await call('POST', '/tasks/' + one.id + '/resume', {});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const out = await until(async () => { const s = await screen(r.body.task.worker.terminal); return /GOT\[[^\]\r\n]*\]/.test(s) && s; }, 'the brief in the worker brought back');
    assert.match(out, /Do that\./);
    assert.doesNotMatch(out, /--resume/, 'a conversation with no turn in it has nothing to resume');
    await talk(r.body.task.owner.sessionId);
    await until(async () => (await call('GET', '/tasks/' + one.id)).body.task.briefed === true, 'the brief to be in');
    await stopAndWait(r.body.task.worker.terminal);
  });
  await t.test('a worker whose brief went in resumes its conversation', async () => {
    const one = (await call('POST', '/tasks', { title: 'Comes back', repo })).body.task;
    await until(async () => (await screen(one.worker.terminal)).includes('GOT['), 'the brief');
    await talk(one.owner.sessionId);
    await until(async () => (await call('GET', '/tasks/' + one.id)).body.task.briefed === true, 'the brief');
    await stopAndWait(one.worker.terminal);
    const r = await call('POST', '/tasks/' + one.id + '/resume', {});
    await until(async () => (await screen(r.body.task.worker.terminal)).includes('--resume'), 'the resume');
    await stopAndWait(r.body.task.worker.terminal);
  });
  await t.test('a mistyped folder is named', async () => {
    const r = await call('POST', '/tasks', { title: 'x', repo: path.join(R.home, 'nowhere') });
    assert.strictEqual(r.status, 400);
    assert.match(r.body.message, /There is no folder/);
  });
  await t.test('a second relay on the same file does not write over it', async () => {
    const before = fs.readFileSync(path.join(R.home, '.office-world', 'tasks.json'), 'utf8');
    const second = await relay({}, R.home);
    t.after(second.stop);
    await until(() => /owns .*tasks\.json/.test(second.output()), 'the warning');
    const r = await second.call('POST', '/tasks', { title: 'From the second relay', repo });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(fs.readFileSync(path.join(R.home, '.office-world', 'tasks.json'), 'utf8'), before);
  });
});
test('a relay started inside a Claude Code session does not pass that session on', async (t) => {
  const R = await relay({ CLAUDE_CODE_CHILD_SESSION: '1' }); t.after(R.stop);
  const a = (await R.call('POST', '/terminals', { cwd: R.home })).body;
  const out = await until(async () => { const s = await R.screen(a.id); return s.includes('child session:') && s; }, 'the session');
  assert.match(out, /child session: none/);
});
