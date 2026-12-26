// The Dev's rules go in --append-system-prompt and only the ticket is typed (ticket 1367). What is typed goes in as one paste
// (relay/typed.ts). Paste arrives whole at any length tried (70000 bytes through the fake claude, 2942 characters with a real one),
// so no limit in the path cuts it, so no test caps the brief's size (ticket 1089). The room records each Dev brief's size when it
// is delivered (the briefed entry in a task's history, relay/tasks.ts), and a person decides on cuts from that.
// A long brief arriving whole is tested in relay/test/tasks.test.ts. This file checks that a typed brief goes in as a
// paste, and what the rules say.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-brief-size-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const tasks = await import('../tasks.ts');
const { PASTE_FROM, asTyped } = await import('../typed.ts');
const lessons = await import('../lessons.ts');
const config = await import('../config.ts');

const worktree = path.join(import.meta.dirname, '..', '..');
const widest = { title: 'A title of the longest kind the room takes, written out so the brief carries it', worktree, branch: 'task/a-title-of-the-longest-kind-aaaaaa', base: 'main', ticket: '999',
  baseNote: 'You started from local commits on main that are not on origin, so your pull request will include them. Say so when you open it.', env: { file: '.env', ports: [41052, 41053] } };

const lessonBytes = () => Number(config.get('lessonBytes'));
const withLessons = (on, fn) => {
  process.env.RELAY_LESSONS = on ? '1' : '0';
  try { return fn(); } finally { delete process.env.RELAY_LESSONS; }
};

test('the Dev brief goes in as one paste, however long it grows, and asTyped wraps it once', () => {
  const brief = withLessons(false, () => tasks.briefing(Object.assign({}, widest, { brief: 'x'.repeat(PASTE_FROM) })).typed);
  assert.ok(Buffer.byteLength(brief) >= PASTE_FROM, 'A long ticket is under ' + PASTE_FROM + ' bytes, so it would be typed as keys, not pasted (relay/typed.ts).');
  const long = brief + ' ' + 'x'.repeat(20000);
  const typed = asTyped(long);
  assert.strictEqual(typed, '\x1b[200~' + long + '\x1b[201~');
  assert.strictEqual(typed.split('\x1b[200~').length, 2, 'one start mark');
  assert.strictEqual(typed.split('\x1b[201~').length, 2, 'one end mark');
});

test('with Use lessons on, the Dev brief grows by no more than the lessons budget, setting Lessons in a brief at most (ticket 1350)', () => {
  const off = withLessons(false, () => Buffer.byteLength(tasks.briefing(widest).rules));
  for (let i = 0; i < 40; i++) lessons.add({ text: 'A title of the longest kind filler lesson ' + i + ' that fills the block up to its limit.' }, false);
  const on = withLessons(true, () => tasks.briefing(widest).rules);
  const block = on.slice(on.indexOf(' Lessons: mistakes'), on.indexOf(' At the end of your ticket, before you stop')).length;
  const ask = withLessons(true, () => Buffer.byteLength(lessons.reportAsk('dev')));
  assert.ok(ask > 0, 'The Dev brief asks for a report of mistakes while lessons are on (ticket 1351).');
  assert.ok(Buffer.byteLength(on) <= off + lessonBytes() + ask, 'The Dev brief with lessons is ' + Buffer.byteLength(on) + ' bytes, over ' + off + ' plus the ' + lessonBytes() + ' byte lessons budget and the ' + ask + ' byte report ask.');
  assert.ok(block > 0 && block <= lessonBytes(), 'The block is ' + block + ' bytes.');
});

test('with Use lessons on, the Dev brief carries the lessons block with the house rules in place of the list of what reviewers find most often', () => {
  const brief = tasks.briefing(widest).rules;
  assert.ok(brief.includes('Lessons: mistakes the room has seen that no relay check stops yet'));
  lessons.HOUSE_RULES.forEach((f) => assert.ok(brief.includes(f), 'The brief lacks the rule ' + f));
  assert.ok(!brief.includes('most often'));
  assert.ok(brief.indexOf('Lessons: mistakes') < brief.indexOf('gh pr checks --watch'));
});

test('with Use lessons off, the Dev brief still lists what reviewers find most often, from the same list, and has no block', () => {
  withLessons(false, () => {
    const brief = tasks.briefing(widest).rules;
    assert.ok(brief.includes('Check what reviewers find most often'));
    lessons.HOUSE_RULES.forEach((f, i) => assert.ok(brief.includes((i + 1) + '. ' + f), 'The brief lacks finding ' + (i + 1)));
    assert.ok(!brief.includes('Lessons: mistakes'));
    assert.ok(brief.indexOf('most often') < brief.indexOf('gh pr checks --watch'));
  });
});

test('the Dev brief says never to put sleep in front of a command, and to load Monitor with ToolSearch before using it', () => {
  const brief = tasks.briefing(widest).rules;
  assert.match(brief, /never put sleep in front of a command/i);
  assert.match(brief, /ToolSearch "select:Monitor"/);
});

test('the Dev brief says at the start that a change to the baked room needs a bake only the person can run, and how to raise it', () => {
  const brief = tasks.briefing(widest).rules;
  assert.match(brief, /adds, moves or removes a solid part of the main floor/);
  assert.match(brief, /no session can run/);
  assert.match(brief, /ticket\.ts post 999 with a text in single quotes that starts with @Lead and says the ticket needs a bake/);
  assert.match(brief, /Start the PR body with "Needs a bake"/);
  assert.ok(brief.indexOf('needs a bake') < brief.indexOf('open a pull request against'), 'it comes before the PR step');
  assert.doesNotMatch(tasks.briefing(Object.assign({}, widest, { ticket: null })).rules, /needs a bake/, 'with no ticket there is nothing to post on');
});

test('the Dev brief says to run only the browser tests of the files it changed, by name, and leave the whole browser suite to CI (T-1226)', () => {
  const brief = tasks.briefing(widest).rules;
  assert.match(brief, /Run only the browser test files you changed; CI runs the rest\./);
});

test('the Dev brief says what to do when docs/openapi.json conflicts (ticket 1146)', () => {
  const brief = withLessons(false, () => tasks.briefing(widest).rules);
  assert.ok(brief.includes('After a merge of main that touched docs/openapi.json, take either side if it conflicts, then run bun run openapi and commit the result.'));
});
