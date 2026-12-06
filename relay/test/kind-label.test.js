// A task's PR gets the label kind:<kind> of its ticket when the relay links the PR, with the GitHub ticket
// store, and a bug ticket's PR also gets the label bug. Through a real relay with a fake `claude` and a fake `gh`.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert');
const { relay, makeRepo, until, removeDir, ROOT } = require('./helpers.js');

const PR = 'https://github.com/acme/widgets/pull/7';

test('a task\'s PR gets its ticket\'s kind label once the task links the PR, and a ticket with no kind adds none', async (t) => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
  const repo = makeRepo(home);
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-')), issuesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const R = await relay({ RELAY_WIP_LIMIT: '3', RELAY_TICKET_STORE: path.join(ROOT, 'relay', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', RELAY_TICKET_FOLDER: repo, RELAY_TICKET_CACHE_MS: '0', GH_CMD: path.join(__dirname, 'fake-gh-both.js'), FAKE_GH_DIR: ghDir, FAKE_GITHUB_DIR: issuesDir }, home);
  t.after(async () => { try { await R.kill(); await R.remove(); } finally { removeDir(ghDir); removeDir(issuesDir); } });
  const edited = () => { try { return fs.readFileSync(path.join(ghDir, 'edited.log'), 'utf8'); } catch (e) { return ''; } };
  const open = async (body, pr) => {
    const ticket = (await R.call('POST', '/tickets', Object.assign({ repo }, body))).body.ticket;
    const started = (await R.call('POST', '/tickets/' + ticket.id + '/start', {})).body.task;
    const task = await until(async () => { const x = (await R.call('GET', '/tasks/' + started.id)).body.task; return x.owner && x; }, 'the task\'s Dev');
    await R.hook({ hook_event_name: 'PostToolUse', session_id: task.owner.sessionId.slice(0, 12), tool_name: 'Bash', pr_url: pr });
    return task;
  };
  const none = await open({ title: 'Plain' }, 'https://github.com/acme/widgets/pull/8');
  await until(async () => (await R.call('GET', '/tasks/' + none.id)).body.task.pr, 'the task with no kind to link its PR');
  await open({ title: 'Fix it', kind: 'bug' }, PR);
  await until(() => edited().includes(PR + ' --add-label bug'), 'the PR to get its labels');
  assert.deepStrictEqual(edited().trim().split('\n'), [PR + ' --add-label kind:bug', PR + ' --add-label bug'], 'the earlier ticket, with no kind, added no label');
});

function direct() {
  const ghDir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-gh-'));
  const answers = (x) => fs.writeFileSync(path.join(ghDir, 'answers.json'), JSON.stringify(x));
  const log = (name) => { try { return fs.readFileSync(path.join(ghDir, name), 'utf8').trim().split('\n'); } catch (e) { return []; } };
  return { ghDir, answers, log };
}

function runOnPr(ghDir, kind = 'bug') {
  const { spawnSync } = require('child_process');
  const script = `
    const kind = require(${JSON.stringify(path.join(ROOT, 'relay', 'kind-label.js'))});
    const tickets = { storeName: 'github', listAll: async () => [{ id: 'T-1', kind: ${JSON.stringify(kind)} }] };
    kind.onPr('t', { ticket: 'T-1', pr: ${JSON.stringify(PR)} }, tickets).then(() => process.exit(0));
  `;
  return spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', env: Object.assign({}, process.env, { HOME: ghDir, GH_CMD: path.join(__dirname, 'fake-gh.js'), FAKE_GH_DIR: ghDir }) });
}

test('a missing kind label is created in the PR\'s repo, then the PR is labeled, and a bug PR also gets the label bug', (t) => {
  const { ghDir, answers, log } = direct();
  t.after(() => removeDir(ghDir));
  answers({ labels: ['bug'], prs: { [PR]: { labels: [] } } });
  const r = runOnPr(ghDir);
  assert.strictEqual(r.stderr, '');
  const calls = log('calls.log');
  assert.deepStrictEqual(calls.map((c) => c.split(' ').slice(0, 2).join(' ')), ['pr edit', 'label create', 'pr edit', 'pr edit']);
  assert.match(calls[1], /^label create kind:bug --repo acme\/widgets --color c5def5 /);
  assert.deepStrictEqual(log('edited.log'), [PR + ' --add-label kind:bug', PR + ' --add-label bug']);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(ghDir, 'answers.json'), 'utf8')).prs[PR].labels, [{ name: 'kind:bug' }, { name: 'bug' }]);
});

test('a repo with no bug label gets one in GitHub\'s red, and a PR of another kind gets no bug label', (t) => {
  const { ghDir, answers, log } = direct();
  t.after(() => removeDir(ghDir));
  answers({ labels: ['kind:bug', 'kind:feature'], prs: { [PR]: { labels: [] } } });
  assert.strictEqual(runOnPr(ghDir).stderr, '');
  assert.match(log('calls.log')[2], /^label create bug --repo acme\/widgets --color d73a4a /);
  assert.deepStrictEqual(log('edited.log'), [PR + ' --add-label kind:bug', PR + ' --add-label bug']);
  fs.rmSync(path.join(ghDir, 'edited.log'));
  assert.strictEqual(runOnPr(ghDir, 'feature').stderr, '');
  assert.deepStrictEqual(log('edited.log'), [PR + ' --add-label kind:feature']);
});

test('a label that cannot be created is logged, and nothing else stops', (t) => {
  const { ghDir, answers, log } = direct();
  t.after(() => removeDir(ghDir));
  answers({ labels: [], failLabel: 'label denied', prs: { [PR]: { labels: [] } } });
  const r = runOnPr(ghDir);
  assert.strictEqual(r.status, 0);
  assert.match(r.stderr, /Could not label .*pull\/7 with kind:bug: label denied/);
  assert.match(r.stderr, /Could not label .*pull\/7 with bug: label denied/);
  assert.deepStrictEqual(log('calls.log').map((c) => c.split(' ').slice(0, 2).join(' ')), ['pr edit', 'label create', 'pr edit', 'label create'], 'no retry after a failed create, and the bug label is still tried');
  assert.deepStrictEqual(log('edited.log'), []);
});
