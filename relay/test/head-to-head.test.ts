// Head-to-head (relay/head-to-head.ts): a start makes two tasks on one ticket with one skill set each, a failed second start
// takes the first back, neither side merges by itself, and a reviewer's brief names no set.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sessionToken, removeDir } from './helpers.ts';

const SETS = { sets: { ours: { dev: { implement: 'implement' } }, theirs: { dev: { implement: 'tdd' } } } };

test('a head-to-head start makes two tasks on one ticket, one skill set each', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '8' });
  t.after(R.stop);
  const repo = makeRepo(R.home);
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify(SETS));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
  git('add', '.'); git('commit', '-qm', 'sets');
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const start = (id, headToHead?) => R.call('POST', '/tickets/' + id + '/start', headToHead === undefined ? {} : { headToHead });

  await t.test('the start makes two tasks, each in its own checkout and branch', async () => {
    const ticket = await file('Compare skills');
    const r = await start(ticket.id, { sets: ['ours', 'plugins'] });
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    const [a, b] = r.body.tasks;
    assert.deepStrictEqual([a.skillSet, b.skillSet], ['ours', 'plugins']);
    assert.deepStrictEqual([a.headToHead.side, b.headToHead.side], ['a', 'b']);
    assert.strictEqual(a.headToHead.id, b.headToHead.id);
    assert.strictEqual(a.ticket, ticket.id);
    assert.strictEqual(b.ticket, ticket.id);
    assert.notStrictEqual(a.worktree, b.worktree);
    assert.notStrictEqual(a.branch, b.branch);
    assert.ok(fs.existsSync(a.worktree) && fs.existsSync(b.worktree));
    assert.strictEqual((await tasks()).length, 2);
    assert.strictEqual((await start(ticket.id)).status, 409, 'the ticket has its tasks, so a plain start is refused');
  });

  await t.test('a plain start has no side', async () => {
    const ticket = await file('Plain one');
    const r = await start(ticket.id);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.task.headToHead, null);
    assert.strictEqual(r.body.tasks, undefined);
  });

  await t.test('a bad request starts nothing', async () => {
    const before = (await tasks()).length;
    const ticket = await file('Refused ones');
    const cases: [any, string][] = [
      [{ sets: ['ours', 'ours'] }, 'bad_head_to_head'],
      [{ sets: ['ours'] }, 'bad_head_to_head'],
      [{ sets: ['ours', 'theirs'], role: 'reviewer' }, 'bad_head_to_head'],
      [{ sets: ['ours', 'theirs'], role: 'pm' }, 'bad_head_to_head'],
      ['ours', 'bad_head_to_head']
    ];
    for (const [h, error] of cases) assert.strictEqual((await start(ticket.id, h)).body.error, error, JSON.stringify(h));
    assert.strictEqual((await tasks()).length, before);
  });

  await t.test('a second set that does not exist takes the first Dev back, and the ticket stays Ready', async () => {
    const before = (await tasks()).length, branches = git('branch', '--list', 'task/*');
    const ticket = await file('Half start');
    const r = await start(ticket.id, { sets: ['theirs', 'nope'] });
    assert.strictEqual(r.status, 400);
    assert.strictEqual(r.body.error, 'bad_skill_set');
    assert.match(r.body.message, /first was taken back/);
    assert.strictEqual((await tasks()).length, before, 'no task is left');
    assert.strictEqual(git('branch', '--list', 'task/*'), branches, 'no branch is left');
    assert.strictEqual((await R.call('GET', '/tickets/' + ticket.id)).body.ticket.status, 'ready');
  });
});

test('only the person starts one, and it needs room for both Devs', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '3' });
  t.after(R.stop);
  const repo = makeRepo(R.home);
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify(SETS));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: repo, encoding: 'utf8' });
  git('add', '.'); git('commit', '-qm', 'sets');
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;
  const tasks = async () => (await R.call('GET', '/tasks')).body.tasks;
  const lead = (await R.call('POST', '/terminals', { cwd: repo })).body;
  await R.hook({ hook_event_name: 'UserPromptSubmit', session_id: lead.sessionId.slice(0, 12), title: '' });
  const token = await until(() => { try { return { 'X-Office-Token': sessionToken(lead.sessionId) }; } catch (e) { return null; } }, 'the session');
  await R.call('POST', '/terminals/lead', { terminal: lead.id, board: true });
  assert.strictEqual((await R.call('POST', '/terminals/lead', { terminal: lead.id, starts: 2, total: 10 })).status, 200);

  const asked = await file('Lead asks');
  const plainAsLead = await R.call('POST', '/tickets/' + asked.id + '/start', {}, token);
  assert.strictEqual(plainAsLead.status, 200, 'the Lead may start a plain ticket: ' + JSON.stringify(plainAsLead.body));
  const other = await file('Lead asks again');
  const refused = await R.call('POST', '/tickets/' + other.id + '/start', { headToHead: { sets: ['ours', 'theirs'] } }, token);
  assert.strictEqual(refused.status, 403);
  assert.strictEqual(refused.body.error, 'forbidden');
  assert.strictEqual((await R.call('GET', '/tickets/' + other.id)).body.ticket.status, 'ready');

  const second = await file('Second plain');
  assert.strictEqual((await R.call('POST', '/tickets/' + second.id + '/start', {})).status, 200);
  const before = (await tasks()).length;
  const full = await R.call('POST', '/tickets/' + other.id + '/start', { headToHead: { sets: ['ours', 'theirs'] } });
  assert.strictEqual(full.status, 409, 'two are building and the limit is 3, so one side has no room');
  assert.strictEqual(full.body.error, 'wip_limit');
  assert.strictEqual((await tasks()).length, before);

  await R.call('POST', '/terminals/' + lead.id + '/stop', {});
});

test('a task made on the tasks route cannot name itself a side of a head-to-head', async (t) => {
  const R = await relay({ RELAY_WIP_LIMIT: '3' });
  t.after(R.stop);
  const repo = makeRepo(R.home);
  const r = await R.call('POST', '/tasks', { title: 'Forged', repo, headToHead: { id: 'x', side: 'a', role: 'dev' } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  assert.strictEqual(r.body.task.headToHead, null);
});

test('the Lead and Autopilot never merge a side of a head-to-head, and the person can', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-'));
  t.after(() => removeDir(scratch));
  process.env.RELAY_STATE_DIR = scratch;
  process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
  const h2h = await import('../head-to-head.ts');
  const autopilot = await import('../autopilot.ts');
  const HEAD = 'a'.repeat(40);
  const pr = { state: 'OPEN', headRefOid: HEAD, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  const verdict = { kind: 'merge', commit: HEAD, posted: true };
  const decide = (byPerson, task) => autopilot.decideFor(byPerson, pr, ['relay/x.ts'], verdict, false, undefined, 'ch', task, { verdicts: [verdict] });
  const plain = { id: 'p', pr: 'https://github.com/o/r/pull/1', base: 'main' };
  const side = { ...plain, headToHead: { id: 'abc', side: 'a', role: 'dev' } };
  assert.strictEqual(decide(false, plain).act, 'merge', 'the same PR on a plain task would merge');
  const step = decide(false, side);
  assert.strictEqual(step.act, 'person');
  assert.strictEqual(step.reason, 'head-to-head');
  assert.match(step.why, /only a person merges it/);
  assert.strictEqual(decide(true, side).act, 'merge', 'the person can pick it');
  assert.strictEqual(h2h.step(plain), null);
  const sides = [plain, side, { ...side, headToHead: { id: 'abc', side: 'b' } }, { ...side, headToHead: { id: 'other', side: 'a' } }];
  assert.deepStrictEqual(h2h.pairOf(sides, side).map((x) => x.headToHead.side), ['a', 'b']);
});

test('a reviewer\'s brief names no skill set', async (t) => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-brief-'));
  t.after(() => removeDir(scratch));
  process.env.RELAY_STATE_DIR = scratch;
  process.env.RELAY_SETTINGS_FILE = path.join(scratch, 'settings.json');
  const top = path.join(scratch, 'repo');
  fs.mkdirSync(path.join(top, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(top, '.claude', 'skill-sets.json'), JSON.stringify({ sets: { 'alpha-set': { reviewer: { 'code-review': 'x' } }, 'beta-set': { reviewer: { 'code-review': 'y' } } } }));
  const checkouts = await import('../checkouts.ts');
  const one = checkouts.reviewPrompt(null, 'Review PR 1.', ' Commit abc.', top, '');
  const two = checkouts.reviewPrompt(null, 'Review PR 2.', ' Commit def.', top, '');
  for (const text of [one, two]) {
    assert.doesNotMatch(text, /alpha-set|beta-set/);
    assert.doesNotMatch(text, /skill set/i);
  }
  assert.strictEqual(one.replace('PR 1', 'PR').replace('abc', 'X'), two.replace('PR 2', 'PR').replace('def', 'X'), 'both sides get the same brief');
});

test('the ticket follows the side that merged, and the other side is closed', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-')));
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  t.after(() => removeDir(ghDir));
  const env = { RELAY_WIP_LIMIT: '8', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir };
  const first = await relay(env, home);
  const repo = makeRepo(home);
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify(SETS));
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.'], { cwd: repo });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'sets'], { cwd: repo });
  const ticket = (await first.call('POST', '/tickets', { title: 'Which side', repo })).body.ticket;
  const [a, b] = (await first.call('POST', '/tickets/' + ticket.id + '/start', { headToHead: { sets: ['ours', 'theirs'] } })).body.tasks;
  await first.kill();
  const PR = 'https://github.com/o/r/pull/77';
  const file = path.join(home, '.office-world', 'tasks.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const side = Object.values(data).flat().find((x: any) => x.id === b.id) as any;
  side.pr = PR;
  side.state = 'in_review';
  side.history = [...(side.history || []), { type: 'merged', at: '2026-11-03T10:00:00.000Z', pr: PR }];
  fs.writeFileSync(file, JSON.stringify(data));
  const again = await relay(env, home);
  t.after(async () => { await again.kill().catch(() => {}); await again.remove(); });
  assert.strictEqual((await again.call('POST', '/tasks/' + b.id + '/move', { to: 'done' })).status, 200);
  const states = async () => (await again.call('GET', '/tasks')).body.tasks.map((x) => [x.id, x.state]);
  assert.deepStrictEqual(await states(), [[a.id, 'done'], [b.id, 'done']], 'the other side is closed');
  assert.strictEqual((await again.call('GET', '/tickets/' + ticket.id)).body.ticket.status, 'done', 'the ticket follows side b');
  assert.strictEqual((await again.call('GET', '/tickets/' + ticket.id)).body.ticket.status, 'done', 'and stays done on the next read');
});

test('a reviewer head-to-head: two reviews of one commit, one counted verdict', async (t) => {
  const PRU = 'https://github.com/acme/widgets/pull/7';
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const R = await relay({ RELAY_WIP_LIMIT: '8', GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir, RELAY_REVIEW_GRACE_MS: '200', RELAY_REVIEW_POLL_SECONDS: '3600' }, null, { autoReview: true });
  t.after(async () => { try { await R.stop(); } finally { removeDir(ghDir); } });
  const repo = makeRepo(R.home), origin = path.join(R.home, 'origin.git');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }).trim();
  git(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.claude', 'skill-sets.json'), JSON.stringify(SETS));
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'sets');
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  git(repo, 'push', '-q', origin, 'HEAD:refs/heads/' + git(repo, 'symbolic-ref', '--short', 'HEAD'));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo })).body.ticket;

  const refused = await file('Refused');
  for (const [h, error] of [[{ role: 'reviewer' }, 'bad_head_to_head'], [{ role: 'reviewer', set: 'nope' }, 'bad_skill_set']] as [any, string][]) {
    assert.strictEqual((await R.call('POST', '/tickets/' + refused.id + '/start', { headToHead: h })).body.error, error, JSON.stringify(h));
  }
  assert.strictEqual((await R.call('GET', '/tasks')).body.tasks.length, 0, 'a refused start leaves no task');

  const ticket = await file('Two reviewers');
  const started = await R.call('POST', '/tickets/' + ticket.id + '/start', { headToHead: { role: 'reviewer', set: 'theirs' } });
  assert.strictEqual(started.status, 200, JSON.stringify(started.body));
  assert.strictEqual(started.body.tasks, undefined, 'one Dev, not two');
  assert.strictEqual(started.body.task.headToHead, null);
  assert.strictEqual(started.body.task.reviewTrial.set, 'theirs');
  const wt = started.body.task.worktree;
  const dev = (await terminals()).find((y) => y.id === started.body.task.worker.terminal);
  fs.writeFileSync(path.join(wt, 'a.txt'), 'change\n');
  git(wt, 'commit', '-qam', 'change');
  execFileSync('git', ['push', '-q', origin, 'HEAD:refs/pull/7/head'], { cwd: wt });
  const head = git(wt, 'rev-parse', 'HEAD');
  fs.writeFileSync(path.join(ghDir, 'answers.json'), JSON.stringify({ prs: { [PRU]: { state: 'OPEN', headRefOid: head, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ name: 'pipeline', status: 'COMPLETED', conclusion: 'SUCCESS' }] } }, api: { 'repos/acme/widgets/pulls/7/files': [{ filename: 'a.txt' }], 'repos/acme/widgets/issues/7/comments': [] } }));
  await say(dev, 'PostToolUse', { pr_url: PRU, cwd: wt });
  const both = await until(async () => { const l = (await terminals()).filter((y) => y.role === 'reviewer' && y.pr === PRU); return l.length === 2 ? l : null; }, 'two reviewers');
  assert.strictEqual(both.filter((x) => x.info).length, 1, 'one of them is information only');
  const counted = both.find((x) => !x.info), info = both.find((x) => x.info);
  const tokenOf = async (s) => ({ 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'its token') });
  const asInfo = await R.call('POST', '/autopilot/verdict', { kind: 'merge' }, await tokenOf(info));
  assert.strictEqual(asInfo.status, 200, JSON.stringify(asInfo.body));
  assert.strictEqual(asInfo.body.info, true);
  const asCounted = await R.call('POST', '/autopilot/verdict', { kind: 'fix' }, await tokenOf(counted));
  assert.strictEqual(asCounted.status, 200, JSON.stringify(asCounted.body));
  assert.strictEqual(asCounted.body.info, undefined);
  const notes = (await R.call('GET', '/autopilot')).body.notes.map((n) => n.text);
  assert.ok(notes.some((n) => /PR #7 .*says fix/.test(n)), 'the counted verdict is kept: ' + notes.join(' | '));
  assert.ok(!notes.some((n) => /says merge/.test(n)), 'the information verdict is not');
});

test('the reviewer plan wants a set, and the second brief is blind and names the set only in its own skills', async () => {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'office-h2h-plan-'));
  process.env.RELAY_STATE_DIR = scratch;
  const h2h = await import('../head-to-head.ts');
  assert.strictEqual(h2h.plan({ role: 'reviewer' }).error, 'bad_head_to_head');
  const ok = h2h.plan({ role: 'reviewer', set: 'theirs' });
  assert.ok(ok.ok);
  assert.deepStrictEqual(h2h.trialOf(ok).set, 'theirs');
  const task = { reviewTrial: h2h.trialOf(ok) };
  assert.ok(h2h.isTrial(task));
  assert.ok(!h2h.isTrial({ headToHead: { id: 'x' } }));
  assert.ok(h2h.blindFor(task).includes('Do not read other reviews'), 'the counted reviewer of a trial is told to stay blind');
  assert.strictEqual(h2h.blindFor({ pr: 'p' }), '', 'a plain task is told nothing');
  const body = h2h.trialBody(task, { pr: 'p', prompt: 'Review it.' });
  assert.strictEqual(body.info, true);
  assert.strictEqual(body.set, 'theirs');
  assert.ok(body.prompt.includes(h2h.BLIND) && body.prompt.includes(h2h.INFO_MARK) && body.prompt.endsWith('Review it.'));
  assert.ok(h2h.isInfo({ info: true }) && !h2h.isInfo({}) && !h2h.isInfo(null));
  removeDir(scratch);
});
