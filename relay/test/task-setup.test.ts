// A repo's own setup for each new Dev checkout, through a real relay with a fake claude (relay/repo-setup.ts):
// the brief waits for setup, a failure or a timeout puts one item on Needs you, and a repo with no file is set up as before.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const sh = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' }).trim();
function project(home, name, file) {
  const repo = makeRepo(home, name);
  fs.writeFileSync(path.join(repo, '.gitignore'), 'deps/\nlocal.cfg\n.env\n');
  sh(repo, 'add', '.gitignore');
  sh(repo, 'commit', '-qm', 'ignore');
  if (file) fs.writeFileSync(path.join(repo, 'room-setup.json'), JSON.stringify(file));
  return repo;
}

test('setup for each new Dev checkout', async (t) => {
  const R = await relay({ RELAY_SETUP_TIMEOUT_MS: '3000' }), { call } = R;
  t.after(R.stop);
  const task = async (id) => (await call('GET', '/tasks')).body.tasks.find((x) => x.id === id);
  const setupItems = async () => (await call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'setup');
  const saved = (id) => { try { return fs.readFileSync(path.join(R.home, '.office-world', 'deliveries.json'), 'utf8').includes('brief ' + id); } catch (e) { return false; } };
  const stop = async (id) => { await call('POST', '/terminals/' + id + '/stop', {}); await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === id), 'it to stop'); };

  await t.test('a repo that is not a Node repo: the brief waits for setup, and setup ran where the Dev works', async () => {
    const gate = path.join(R.home, 'gate');
    execFileSync('mkfifo', [gate]);
    const repo = project(R.home, 'plain', { setup: 'cat ' + JSON.stringify(gate) + ' && mkdir deps && echo installed > deps/lib && env > deps/env', copy: ['local.cfg', '.env'] });
    fs.writeFileSync(path.join(repo, 'local.cfg'), 'mode=dev\n');
    fs.writeFileSync(path.join(repo, '.env'), 'REAL=value-from-main\n');
    const made = (await call('POST', '/tasks', { title: 'Plain', repo })).body.task;
    assert.strictEqual(made.setup.state, 'running');
    assert.strictEqual(made.briefed, false);
    assert.strictEqual(saved(made.id), false, 'the brief is not saved for delivery while setup runs');
    assert.deepStrictEqual(await setupItems(), []);
    assert.strictEqual((await call('POST', '/terminals/' + made.worker.terminal + '/stop', {})).status, 200, 'the worker is stopped');
    await until(async () => !(await call('GET', '/terminals')).body.terminals.some((x) => x.id === made.worker.terminal), 'it to stop');
    const again = await call('POST', '/tasks/' + made.id + '/resume', {});
    assert.strictEqual(again.status, 409, 'Bring back does not deliver the brief while setup runs');
    assert.strictEqual(again.body.error, 'setting_up');
    fs.writeFileSync(gate, 'go\n');
    await until(async () => (await task(made.id)).setup.ok === true, 'setup to pass');
    assert.strictEqual(fs.readFileSync(path.join(made.worktree, 'deps/lib'), 'utf8'), 'installed\n', 'it ran in the checkout');
    assert.strictEqual(fs.readFileSync(path.join(made.worktree, 'local.cfg'), 'utf8'), 'mode=dev\n', 'a listed file was copied');
    assert.ok(!fs.readFileSync(path.join(made.worktree, '.env'), 'utf8').includes('value-from-main'), 'the stub .env is the only .env');
    assert.doesNotMatch(fs.readFileSync(path.join(made.worktree, 'deps/env'), 'utf8'), /RELAY_KEY|RELAY_TERMINAL/, 'setup never sees the relay\'s keys');
    assert.strictEqual(sh(made.worktree, 'status', '--porcelain'), '', 'nothing it made reaches git');
    const done = await task(made.id);
    assert.ok(done.history.some((h) => /Setup passed, with 1 file copied/.test(h.note)));
    assert.ok(done.history.some((h) => /Setup did not copy \.env: .*secret check/.test(h.note)), 'the refusal is on the task');
    const fresh = (await call('POST', '/tasks/' + made.id + '/resume', {})).body.task;
    const screen = await until(async () => { const s = (await R.screen(fresh.worker.terminal)).replace(/\s+/g, ' '); return /GOT\[[^\]]*\]/.test(s) && s; }, 'the brief');
    assert.match(screen, /The checkout's setup has run and passed \(room-setup\.json\)\./, 'the brief says so in one line');
    await stop(fresh.worker.terminal);
  });

  await t.test('a failed setup puts one item on Needs you with the last lines, and the brief is held', async () => {
    const repo = project(R.home, 'fails', { setup: 'echo first; echo "npm exploded" >&2; exit 3' });
    const made = (await call('POST', '/tasks', { title: 'Fails', repo })).body.task;
    const item = await until(async () => (await setupItems())[0], 'the Needs you item');
    assert.strictEqual((await setupItems()).length, 1);
    assert.match(item.line, /Look at the setup of task .*it failed/);
    assert.match(item.line, /npm exploded\nSetup ended with code 3\./);
    assert.strictEqual((await task(made.id)).briefed, false);
    assert.strictEqual(saved(made.id), false, 'the brief is not saved for delivery');
    assert.strictEqual((await call('GET', '/needs-you')).body.items.filter((i) => i.task === made.id).length, 1, 'one item, not the idle-Dev prompt too');
    await stop(made.worker.terminal);
  });

  await t.test('a setup that runs past the limit fails, with one item', async () => {
    const repo = project(R.home, 'slow', { setup: 'echo started; sleep 60' });
    const made = (await call('POST', '/tasks', { title: 'Slow', repo })).body.task;
    const item = await until(async () => (await setupItems()).find((i) => i.task === made.id), 'the item', 15000);
    assert.match(item.line, /it ran too long and was ended/);
    assert.match(item.line, /started\nSetup ran longer than 3 seconds/);
    assert.strictEqual((await task(made.id)).setup.timedOut, true);
    await stop(made.worker.terminal);
  });

  await t.test('a repo with no file is set up as before', async () => {
    const repo = project(R.home, 'none', null);
    const made = (await call('POST', '/tasks', { title: 'None', repo })).body.task;
    assert.strictEqual(made.setup, null);
    const screen = await until(async () => { const s = (await R.screen(made.worker.terminal)).replace(/\s+/g, ' '); return /GOT\[[^\]]*\]/.test(s) && s; }, 'the brief');
    assert.doesNotMatch(screen, /setup has run/);
    await stop(made.worker.terminal);
  });

  const finishAndClean = async (made) => {
    await until(async () => (await task(made.id)).setup.ok === true, 'setup to pass');
    await stop(made.worker.terminal);
    assert.strictEqual((await call('POST', '/tasks/' + made.id + '/move', { to: 'waiting_on_you' })).status, 200);
    assert.strictEqual((await call('POST', '/tasks/' + made.id + '/move', { to: 'done' })).status, 200);
    return call('POST', '/tasks/' + made.id + '/clean', {});
  };

  await t.test('Clean up runs the repo\'s clean-up in the checkout before it is removed, with no relay key', async () => {
    const mark = path.join(R.home, 'cleaned-ok');
    const repo = project(R.home, 'tidy', { setup: 'true', cleanup: 'pwd > ' + JSON.stringify(mark) + ' && env >> ' + JSON.stringify(mark) + ' && ls room-setup.json >> ' + JSON.stringify(mark) + ' 2>&1; test -d .git' });
    const made = (await call('POST', '/tasks', { title: 'Tidy', repo })).body.task;
    const cleaned = await finishAndClean(made);
    assert.strictEqual(cleaned.status, 200, JSON.stringify(cleaned.body));
    const out = fs.readFileSync(mark, 'utf8');
    assert.strictEqual(path.basename(out.split('\n')[0]), path.basename(made.worktree), 'it ran in the checkout, before the folder was removed');
    assert.doesNotMatch(out, /RELAY_KEY|RELAY_TERMINAL/, 'clean-up never sees the relay\'s keys');
    assert.strictEqual(fs.existsSync(made.worktree), false, 'the checkout is removed');
  });

  await t.test('a clean-up that fails, or runs past the limit, does not stop the removal', async () => {
    for (const [name, cleanup] of [['fails', 'echo ran > MARK; echo boom >&2; exit 3'], ['slow', 'echo ran > MARK; sleep 60']]) {
      const mark = path.join(R.home, 'cleaned-' + name);
      const repo = project(R.home, 'clean-' + name, { setup: 'true', cleanup: cleanup.replace('MARK', JSON.stringify(mark)) });
      const made = (await call('POST', '/tasks', { title: 'Clean ' + name, repo })).body.task;
      const cleaned = await finishAndClean(made);
      assert.strictEqual(cleaned.status, 200, name + ': ' + JSON.stringify(cleaned.body));
      assert.strictEqual(fs.readFileSync(mark, 'utf8'), 'ran\n', name + ': clean-up ran');
      assert.strictEqual(fs.existsSync(made.worktree), false, name + ': the checkout is removed');
      assert.strictEqual((await call('GET', '/tasks')).body.tasks.some((x) => x.id === made.id), false, name + ': the task is gone');
    }
  });

  await t.test('a repo with no clean-up, or whose setup never ran, runs none', async () => {
    const mark = path.join(R.home, 'cleaned-never');
    const repo = project(R.home, 'nofile', null);
    fs.writeFileSync(path.join(repo, 'room-setup.json'), JSON.stringify({ cleanup: 'echo ran > ' + JSON.stringify(mark) }));
    const made = (await call('POST', '/tasks', { title: 'Late file', repo })).body.task;
    assert.strictEqual(made.setup.state, 'running', 'this one has a file at the start');
    const plain = project(R.home, 'plain2', null);
    const other = (await call('POST', '/tasks', { title: 'No file', repo: plain })).body.task;
    await stop(other.worker.terminal);
    assert.strictEqual((await call('POST', '/tasks/' + other.id + '/move', { to: 'waiting_on_you' })).status, 200);
    assert.strictEqual((await call('POST', '/tasks/' + other.id + '/move', { to: 'done' })).status, 200);
    fs.writeFileSync(path.join(plain, 'room-setup.json'), JSON.stringify({ cleanup: 'echo ran > ' + JSON.stringify(mark + '2') }));
    assert.strictEqual((await call('POST', '/tasks/' + other.id + '/clean', {})).status, 200);
    assert.strictEqual(fs.existsSync(mark + '2'), false, 'a file added after the task started, with no setup run, runs no clean-up');
    assert.strictEqual(fs.existsSync(other.worktree), false);
  });
});
