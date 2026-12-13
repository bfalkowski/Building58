// The Dev's brief is typed into the session as one paste (relay/typed.ts). Paste arrives whole at any
// length tried (70000 bytes through the fake claude, 2942 characters with a real one), so no limit in the
// path cuts it. This keeps the brief to a size a person can still read, and names the size when it grows.
// It measures the brief with no skills and no standing rules, in an empty state folder. A live room adds
// the Dev's skills (relay/skills.ts) and up to 10 standing rules (relay/rules.ts), so a brief there can be
// several KB longer than this number.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-brief-size-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const tasks = require('../tasks.ts');
const { PASTE_FROM } = require('../typed.ts');

const BUDGET = 9000;
const worktree = path.join(import.meta.dirname, '..', '..');
const widest = { title: 'A title of the longest kind the room takes, written out so the brief carries it', worktree, branch: 'task/a-title-of-the-longest-kind-aaaaaa', base: 'main', ticket: '999',
  baseNote: 'You started from local commits on main that are not on origin, so your pull request will include them. Say so when you open it.', env: { file: '.env', ports: [41052, 41053] } };

test('the Dev brief, without skills and rules, stays under ' + BUDGET + ' bytes, and goes in as a paste', () => {
  const size = Buffer.byteLength(tasks.briefing(widest));
  assert.ok(size < BUDGET, 'The Dev brief is ' + size + ' bytes, over the ' + BUDGET + ' byte budget. Shorten it, or raise BUDGET in relay/test/brief-size.test.ts on purpose.');
  assert.ok(size >= PASTE_FROM, 'The Dev brief is ' + size + ' bytes, under ' + PASTE_FROM + ', so it would be typed as keys, not pasted (relay/typed.ts).');
});

test('the Dev brief has the step that lists the findings reviewers make most often', () => {
  const brief = tasks.briefing(widest);
  assert.ok(brief.includes('Check what reviewers find most often'));
  tasks.COMMON_FINDINGS.forEach((f, i) => assert.ok(brief.includes((i + 1) + '. ' + f), 'The brief lacks finding ' + (i + 1)));
  assert.ok(brief.indexOf('most often') < brief.indexOf('gh pr checks --watch'));
});

test('the Dev brief says never to put sleep in front of a command, and to load Monitor with ToolSearch before using it', () => {
  const brief = tasks.briefing(widest);
  assert.match(brief, /never put sleep in front of a command/i);
  assert.match(brief, /ToolSearch "select:Monitor"/);
});

test('the Dev brief says at the start that a change to the baked room needs a bake only the person can run, and how to raise it', () => {
  const brief = tasks.briefing(widest);
  assert.match(brief, /adds, moves or removes a solid part of the main floor/);
  assert.match(brief, /no session can run/);
  assert.match(brief, /ticket\.ts post 999 with a text in single quotes that starts with @Lead and says the ticket needs a bake/);
  assert.match(brief, /Start the PR body with "Needs a bake"/);
  assert.ok(brief.indexOf('needs a bake') < brief.indexOf('open a pull request against'), 'it comes before the PR step');
  assert.doesNotMatch(tasks.briefing(Object.assign({}, widest, { ticket: null })), /needs a bake/, 'with no ticket there is nothing to post on');
});

test('the Dev brief says to run only the browser tests of the files it changed, by name, and leave the whole browser suite to CI (T-1226)', () => {
  const brief = tasks.briefing(widest);
  assert.match(brief, /Run only the browser test files you changed; CI runs the rest\./);
});
