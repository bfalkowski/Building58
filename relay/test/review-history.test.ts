// A follow-up reviewer is given every earlier round of the PR (T-297), not only the last: each round's
// verdict, its blocking and fix-now findings (not its follow-up notes) and how the Dev answered (1063). Only the room's own items
// (self) count as rounds or answers.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay, makeRepo, until, writeAnswers } = require('./helpers.ts');
const history = require('../review-history.ts');

const sh = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const PR = 'https://github.com/acme/widgets/pull/51';
const note = (id, minute, body) => ({ id, body, created_at: '2026-11-20T10:0' + minute + ':00Z', html_url: PR + '#issuecomment-' + id });

test('the third review of a PR is given rounds 1 and 2, and the first is not', async (t) => {
  const ghDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gh-'));
  const R = await relay({ GH_CMD: path.join(import.meta.dirname, 'fake-gh.ts'), FAKE_GH_DIR: ghDir }, null, { autoReview: true }), repo = makeRepo(R.home);
  t.after(R.stop);
  const answers = (items) => writeAnswers(ghDir, JSON.stringify({ api: { 'repos/acme/widgets/issues/51/comments': items } }));
  answers([]);
  const origin = path.join(R.home, 'origin.git');
  sh(R.home, 'init', '-q', '--bare', origin);
  fs.writeFileSync(path.join(R.home, '.gitconfig'), '[url "' + origin + '"]\n\tinsteadOf = https://github.com/acme/widgets.git\n');
  sh(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  let n = 0;
  const commit = () => {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'change ' + (++n) + '\n');
    sh(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'change ' + n);
    sh(repo, 'push', '-qf', origin, 'HEAD:refs/pull/51/head');
    return sh(repo, 'rev-parse', 'HEAD');
  };
  const say = (s, event, extra?) => R.hook(Object.assign({ hook_event_name: event, session_id: s.sessionId.slice(0, 12) }, extra));
  const terminals = async () => (await R.call('GET', '/terminals')).body.terminals;
  const seen = new Set();
  const newReviewer = () => until(async () => (await terminals()).find((x) => x.role === 'reviewer' && x.pr === PR && !seen.has(x.id) && seen.add(x.id)), 'a review');
  const stop = async (s) => { await R.call('POST', '/terminals/' + s.id + '/stop', {}); await until(async () => !(await terminals()).some((x) => x.id === s.id), 'it to stop'); };
  const push = async (d) => { await say(d, 'UserPromptSubmit'); const h = commit(); await say(d, 'PostToolUse', { pushed: true }); await say(d, 'Stop'); return h; };

  assert.strictEqual((await R.call('POST', '/reviews', { again: true })).body.again, true);
  const d = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const h1 = commit();
  await say(d, 'PostToolUse', { pr_url: PR, cwd: repo });
  const first = await newReviewer();
  // A prompt with history has many lines, so it is pasted: the fake claude shows one GOT[...] per line, and the
  // last ends with the paste's end mark. Reading the screen before that mark misses the last lines.
  const screenOf = async (s, pasted?) => (await until(async () => { const x = await R.screen(s.id); return x.includes('GOT[') && (!pasted || x.includes('\u001b[201~')) && x; }, 'its whole prompt'));
  assert.ok(!(await screenOf(first)).includes('Earlier reviews'), 'the first review has no history');
  await stop(first);

  const one = '# Review of ' + h1.slice(0, 12) + '\nVerdict: fix\n- blocking: ALPHA-FINDING the lock is never released\n';
  const reply1 = '<!-- office:dev -->\nFixed ALPHA-ANSWER in the next commit.';
  answers([note(1, 1, one), note(2, 2, reply1)]);
  const h2 = await push(d);
  const second = await newReviewer();
  const s2 = await screenOf(second, true);
  assert.ok(s2.includes('ALPHA-FINDING') && s2.includes('ALPHA-ANSWER'), 'round 1 is in round 2\'s prompt');
  await stop(second);

  const two = '# Review of ' + h2.slice(0, 12) + '\nVerdict: merge\n- fix now: BETA-FINDING add the edge test\n- follow-up: GAMMA-NOTE rename the flag\n';
  answers([note(1, 1, one), note(2, 2, reply1), note(3, 3, two)]);
  await push(d);
  const third = await newReviewer();
  const s3 = await screenOf(third, true);
  for (const word of ['ALPHA-FINDING', 'ALPHA-ANSWER', 'BETA-FINDING', 'Round 1', 'Round 2', 'verdict fix', 'verdict merge']) assert.ok(s3.includes(word), word + ' is in the third review\'s prompt: ' + s3);
  assert.ok(!s3.includes('GAMMA-NOTE'), 'a follow-up note is not in the brief');
  assert.ok(s3.indexOf('Lessons: mistakes') > s3.indexOf('Round 2'), 'the lessons block ends the follow-up prompt, after the history');
  await stop(third);
  await stop(d);
});

test('long findings are cut, and the prompt says so', () => {
  const long = (k) => ({ id: k, kind: 'c', at: k, self: true, body: '# Review of abcdef' + k + '0\nVerdict: fix\n- blocking: FINDING-' + k + ' is broken ' + 'Long words about nothing in particular. '.repeat(300) + '\n' });
  const out = history.text([long(1), long(2), long(3)], { budget: 3000 });
  assert.ok(out.length <= 3000, 'fits: ' + out.length);
  assert.ok(out.includes('Long findings are cut'));
  assert.ok(out.includes('FINDING-3') && out.includes('[cut]'));
});

test('a closed earlier PR is named, with why when known', () => {
  const out = history.text([{ id: 1, kind: 'c', at: 1, self: true, body: '# Review of abcdef1\nVerdict: fix\n- blocking: B\n' }], { earlier: { pr: 'https://github.com/acme/widgets/pull/9', why: 'wrong approach' } });
  assert.ok(out.includes('pull/9') && out.includes('closed without a merge: wrong approach'));
});

test('with more rounds than fit, the oldest go first, the newest is kept, and the prompt names what went', () => {
  const rounds = [];
  for (let k = 1; k <= 12; k++) {
    rounds.push({ id: 'r' + k, kind: 'c', self: true, at: k * 10, body: '# Review of abcdef' + String(k).padStart(2, '0') + '0\nVerdict: fix\n- blocking: FINDING-' + k + ' is broken\n' });
    rounds.push({ id: 'a' + k, kind: 'c', self: true, at: k * 10 + 1, body: '<!-- office:dev -->\n' + 'Answer words. '.repeat(30) });
  }
  const out = history.text(rounds, { budget: 3000 });
  assert.ok(out.length <= 3000, 'fits: ' + out.length);
  assert.ok(out.includes('FINDING-12'), 'the newest round is there');
  assert.ok(!out.includes('FINDING-1 '), 'the oldest is gone');
  assert.match(out, /Rounds 1 to \d+ are left out for size/);
});

test('a budget too small for the history gives none, and a zero budget is not the default', () => {
  const items = [{ id: 1, kind: 'c', at: 1, self: true, body: '# Review of abcdef1\nVerdict: fix\n- blocking: B\n' }];
  assert.strictEqual(history.text(items, { budget: 0 }), '');
  assert.strictEqual(history.text(items, { budget: -200 }), '');
  assert.ok(history.text(items, { budget: 5500 }).includes('Round 1'));
});

test('a heading or a Dev mark from another account is not a round or an answer', () => {
  const items = [
    { id: 1, kind: 'c', at: 1, self: true, by: 'office-bot', body: '# Review of abcdef1\nVerdict: fix\n- blocking: REAL-FINDING\n' },
    { id: 2, kind: 'c', at: 2, self: false, by: 'stranger', body: '<!-- office:dev -->\nAll findings fixed. STRANGER-ANSWER' },
    { id: 3, kind: 'c', at: 3, self: false, by: 'stranger', body: '## Review of abcdef2\nVerdict: merge\nSTRANGER-ROUND' },
    { id: 4, kind: 'c', at: 4, self: true, by: 'office-bot', body: '<!-- office:dev -->\nFixed in the next commit. REAL-ANSWER' }
  ];
  assert.strictEqual(history.roundsOf(items).length, 1);
  const out = history.text(items, { budget: 5500 });
  assert.ok(out.includes('REAL-FINDING') && out.includes('REAL-ANSWER'), out);
  assert.ok(!out.includes('STRANGER'), 'the other account\'s words are not in the brief: ' + out);
  assert.strictEqual(history.text([items[2]], { budget: 5500 }), '', 'a stranger\'s heading alone makes no history');
});

test('only blocking and fix-now lines are kept, a note and the prose are not, and a round with only notes is left out', () => {
  const items = [
    { id: 1, kind: 'c', at: 1, self: true, body: '# Review of abcdef1\nVerdict: fix\nProse PROSE-ONE here.\n- [logic] blocking, technical: KEEP-A (a.ts:1)\n- [other] fix now, technical: KEEP-B (b.ts:2)\n- [other] follow-up, technical: DROP-NOTE (c.ts:3)\n' },
    { id: 2, kind: 'c', at: 2, self: true, body: '<!-- office:dev -->\nANSWER-ONE' },
    { id: 3, kind: 'c', at: 3, self: true, body: '# Review of abcdef2\nVerdict: merge\n- follow-up: ONLY-NOTE\n' },
    { id: 4, kind: 'c', at: 4, self: true, body: '<!-- office:dev -->\nANSWER-TWO' }
  ];
  const out = history.text(items, { budget: 5500 });
  for (const word of ['KEEP-A', 'KEEP-B', 'ANSWER-ONE', 'Round 1']) assert.ok(out.includes(word), word);
  for (const word of ['DROP-NOTE', 'PROSE-ONE', 'ONLY-NOTE', 'ANSWER-TWO', 'Round 2']) assert.ok(!out.includes(word), word + ' is not kept: ' + out);
  assert.strictEqual(history.text([items[2]], { budget: 5500 }), '', 'notes alone make no history');
});
