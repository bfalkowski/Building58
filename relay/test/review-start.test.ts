// The Dev is not told when a review of its PR starts (T-1092): the message needed nothing from it, and
// each one cost the Dev a model turn. A follow-up review counts as a start too. The Dev's card shows it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until } = require('./helpers.js');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = (n) => 'https://github.com/acme/widgets/pull/' + n;

test('the Dev is typed nothing when a review starts, at the first review or at a follow-up', async (t) => {
  const R = await relay({}, null, { autoReview: true }), repo = makeRepo(R.home);
  t.after(R.stop);
  const origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  let n = 0;
  const commit = (pr) => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'change ' + (++n) + '\n');
    sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change ' + n);
    sh(repo, 'push', '-qf', origin, 'HEAD:refs/pull/' + pr.split('/').pop() + '/head');
    return sh(repo, 'rev-parse', 'HEAD');
  };
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const seen = new Set();
  const newReviewer = (pr) => until(async () => (await terminals()).find((x) => x.role === 'reviewer' && x.pr === pr && !seen.has(x.id) && seen.add(x.id)), 'a review of ' + pr);
  const stop = async (s) => { await R.call('POST', '/terminals/' + s.id + '/stop', {}); await until(async () => !(await terminals()).some((x) => x.id === s.id), 'it to stop'); };
  const quiet = async (d) => {
    const who = (await terminals()).find((x) => x.id === d.id).who;
    const marks = (screen) => (screen.match(/GOT\[The room chat board has new posts/g) || []).length;
    const before = marks(await R.screen(d.id));
    for (let n = 1; n <= 2; n++) {
      assert.strictEqual((await R.call('POST', '/chat/office', { text: '@' + who + ' a post that marks the end of the queue ' + n })).status, 201);
      await until(async () => marks(await R.screen(d.id)) === before + n, 'the note that queues behind any review-start note');
    }
    const screen = await R.screen(d.id);
    assert.ok(!screen.includes('review of your PR') && !screen.includes('need not do anything'), screen);
  };

  assert.strictEqual((await R.call('POST', '/reviews', { again: true })).body.again, true);
  const r = await R.call('POST', '/terminals', { cwd: repo });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  const d = r.body, pr = PR(41);
  commit(pr);
  await say(d, 'PostToolUse', { pr_url: pr, cwd: repo });
  const first = await newReviewer(pr);
  assert.ok(first.who && first.who !== d.who, 'the reviewer has a name of its own: ' + first.who);
  await quiet(d);
  await stop(first);

  // A push brings a follow-up review, of the new commit.
  await say(d, 'UserPromptSubmit');
  commit(pr);
  await say(d, 'PostToolUse', { pushed: true }); await say(d, 'Stop');
  const second = await newReviewer(pr);
  await quiet(d);
  await stop(second);
  await stop(d);
});
