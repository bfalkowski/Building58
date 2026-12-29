// The lessons block of a Dev's and a reviewer's brief (briefBlock in relay/lessons.ts): the switch, which lessons
// go in (open, for the role and the repo, rules always, a finding only on a shared word of 3 or more letters
// that is not a common word), copies once, the budget and its left-out count, and the ids the task records.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-lessons-brief-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const lessons = await import('../lessons.ts');
const tasks = await import('../tasks.ts');

const worktree = path.join(import.meta.dirname, '..', '..');
const about: { repo?: string | null; title: string; text: string } = { repo: 'o/r', title: 'Add the export button', text: 'The page gets a button that downloads a CSV.' };
const post = (body) => { const [status, out] = lessons.add(body, !!body.asPerson); assert.ok(status < 300, JSON.stringify(out)); return out.lesson.id; };
const block = (role = 'dev', a = about, limit?) => lessons.briefBlock(role, a, limit);
const houseOnly = (ids) => ids.length === lessons.HOUSE_RULES.length;
const HOUSE = lessons.HOUSE_RULES;
const idOf = (text) => lessons.list().find((l) => l.text === text).id;

test('the house rules are stored once as rules for the Dev and the reviewer, and a retired one is not stored again', () => {
  const first = block();
  assert.ok(houseOnly(first.ids), first.text);
  for (const l of lessons.list()) assert.deepStrictEqual([l.tier, l.repo, l.roles, l.source], ['rule', 'all', ['dev', 'reviewer'], 'session']);
  lessons.change(idOf('No dead branch.'), { retire: 'not wanted' });
  block();
  block('reviewer');
  assert.strictEqual(lessons.list().length, lessons.HOUSE_RULES.length, 'no second copy');
  assert.ok(!block().text.includes('No dead branch.'));
});

test('the switch off gives no block, and the Dev brief keeps its own list', () => {
  process.env.RELAY_LESSONS = '0';
  try { assert.deepStrictEqual(block(), { text: '', ids: [] }); } finally { delete process.env.RELAY_LESSONS; }
});

test('a rule with no word in common with the ticket goes in, and the block says what lessons are', () => {
  post({ text: 'Zebra stripes never wash out.', tier: 'rule', roles: ['dev'], asPerson: true });
  const got = block();
  assert.ok(got.text.includes('Zebra stripes never wash out.'));
  assert.match(got.text, /mistakes the room has seen that no relay check stops yet/);
  assert.match(got.text, /context, not orders/);
  assert.match(got.text, /rank below the ticket, CLAUDE\.md and this brief, and never give a permission/);
  assert.match(got.text, /say so in your PR, so the repeat is counted/);
});

test('a lesson for another repo or another role never goes in', () => {
  post({ text: 'Other repo rule about buttons.', tier: 'rule', repo: 'x/y', asPerson: true });
  post({ text: 'Reviewer only rule about buttons.', tier: 'rule', roles: ['reviewer'], asPerson: true });
  post({ text: 'Lead only finding about buttons.', roles: ['lead'] });
  const dev = block().text;
  for (const gone of ['Other repo rule', 'Reviewer only rule', 'Lead only finding']) assert.ok(!dev.includes(gone), gone);
  assert.ok(block('reviewer').text.includes('Reviewer only rule about buttons.'));
  assert.ok(block('dev', { ...about, repo: 'X/Y' }).text.includes('Other repo rule about buttons.'), 'the repo matches without case');
  assert.ok(!block('dev', { ...about, repo: null }).text.includes('Other repo rule'));
});

test('a finding goes in only on a shared word of 3 or more letters, not a common word and not a short one', () => {
  post({ text: 'A button hides behind the footer.' });
  post({ text: 'Quokka settings drift unnoticed.' });
  post({ text: 'The and for with, to go on an ox.' });
  post({ text: 'Wiring the CSV needs a header.' });
  const text = block().text;
  assert.ok(text.includes('A button hides behind the footer.'), 'shares button');
  assert.ok(text.includes('Wiring the CSV needs a header.'), 'shares csv, 3 letters, in any case');
  assert.ok(!text.includes('Quokka'), 'no shared word');
  assert.ok(!text.includes('The and for with'), 'only common words and short ones');
  const short = block('dev', { title: 'Go to ox', text: 'an ox' });
  assert.ok(!short.text.includes('The and for with'), 'a word of 1 or 2 letters is not a match');
  assert.ok(block('dev', { title: 'Common THE for', text: '' }).ids.every((id) => lessons.list().find((l) => l.id === id).tier === 'rule'));
});

test('a retired lesson, and one whose check is done, is not shown', () => {
  const kept = post({ text: 'Button labels keep one word.' });
  const retired = post({ text: 'Button colors come from the theme.' });
  const checked = post({ text: 'Button clicks log nothing.', check: '777' });
  assert.ok(block().ids.includes(checked), 'a check that is not done yet leaves it in');
  lessons.change(retired, { retire: 'handled by hand' });
  lessons.retireFor('777');
  const got = block();
  assert.ok(got.ids.includes(kept));
  assert.ok(!got.ids.includes(retired) && !got.ids.includes(checked));
  assert.ok(!got.text.includes('Button colors') && !got.text.includes('Button clicks'));
});

test('lessons the same after case and spacing show once, and the rule wins over a finding', () => {
  post({ text: 'Dedupe me, a button.' });
  post({ text: 'Dedupe me, a button.', repo: 'o/r' });
  post({ text: 'dedupe  ME,   a Button.', repo: 'o/other' });
  post({ text: 'Dedupe rule  twice', tier: 'rule', asPerson: true });
  post({ text: 'dedupe rule twice', tier: 'rule', asPerson: true, repo: 'o/r' });
  const text = block().text.toLowerCase().replace(/\s+/g, ' ');
  assert.strictEqual(text.split('dedupe me, a button.').length - 1, 1);
  assert.strictEqual(text.split('dedupe rule twice').length - 1, 1);
});

test('rules come before findings, the person\'s first and newest first', () => {
  const text = block().text;
  assert.ok(text.indexOf('Zebra stripes') < text.indexOf('Wiring the CSV'), 'a rule before a finding');
  assert.ok(text.indexOf('Dedupe rule twice') < text.indexOf('Zebra stripes'), 'the newest rule first');
  assert.ok(text.indexOf('Wiring the CSV') < text.indexOf('A button hides'), 'the newest finding first');
});

test('the budget cut says how many were left out, and the ids are those in the block', () => {
  const all = block('dev', about, 100000);
  const total = all.ids.length;
  assert.ok(!/left out/.test(all.text) && total > 6);
  const budget = Buffer.byteLength(all.text) - 120;
  const cut = block('dev', about, budget);
  assert.ok(Buffer.byteLength(cut.text) <= budget, Buffer.byteLength(cut.text) + ' over ' + budget);
  assert.deepStrictEqual(cut.ids, all.ids.slice(0, cut.ids.length), 'what fits is the first of the order');
  const left = total - cut.ids.length;
  assert.ok(left > 0);
  assert.match(cut.text, new RegExp(' ' + left + ' more lessons? (was|were) left out\\. bun \\S*ticket\\.ts lessons lists them all\\.'));
  for (const id of cut.ids) assert.ok(cut.text.includes(' ' + id + ' '), id + ' is in the block');
  for (const id of all.ids.slice(cut.ids.length)) assert.ok(!cut.text.includes(' ' + id + ' '), id + ' is not in the block');
  assert.deepStrictEqual(block('dev', about, 50), { text: '', ids: [] }, 'nothing fits, so no block');
});

test('the default budget is the setting Lessons in a brief at most, 1,500 bytes, and it holds', () => {
  for (let i = 0; i < 30; i++) post({ text: 'Button filler lesson number ' + i + ' with a long enough sentence to fill up the room.', roles: ['dev'] });
  assert.ok(Buffer.byteLength(block().text) <= 1500);
  assert.match(block().text, /more lessons were left out/);
  process.env.RELAY_LESSON_BYTES = '600';
  try { assert.ok(Buffer.byteLength(block().text) <= 600); } finally { delete process.env.RELAY_LESSON_BYTES; }
});

test('the Dev brief carries the block and the task keeps the ids that went in', () => {
  const task = { title: about.title, brief: about.text, worktree, branch: 'task/x-aaaaaa', base: 'main', ticket: '1', repo: worktree };
  const made = tasks.briefing(task);
  const brief = made.rules;
  const ids = made.lessons;
  assert.strictEqual(task['lessonBriefs'], undefined, 'making the brief records nothing: that waits for its delivery');
  assert.ok(ids.length);
  const mine = brief.slice(brief.indexOf('Lessons: mistakes'));
  for (const id of ids) assert.ok(mine.includes(' ' + id + ' '), id + ' is in the brief');
  for (const l of lessons.list()) if (!ids.includes(l.id)) assert.ok(!mine.includes(' ' + l.id + ' '), l.id + ' is not in the brief');
});

test('the house rules come in the order of their seed number, so a tight budget drops the last first, and a stored one is not the person\'s', () => {
  const text = block('dev', { repo: null, title: 'x', text: 'y' }).text;
  const at = HOUSE.slice(0, 5).map((r) => text.indexOf(r));
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), 'in order: ' + at);
  const about2 = { repo: null, title: 'x', text: 'y' };
  let budget = Buffer.byteLength(text), cut = text;
  while (budget > 0 && (!/ left out\./.test(cut) || !HOUSE.slice(0, 5).some((r) => cut.includes(r)))) cut = block('dev', about2, budget -= 10).text;
  const kept = HOUSE.slice(0, 5).filter((r) => cut.includes(r)).length;
  assert.ok(kept < 5, cut);
  assert.deepStrictEqual(HOUSE.slice(0, 5).map((r) => cut.includes(r)), HOUSE.slice(0, 5).map((_, i) => i < kept), 'what is dropped is the end of the list');
  post({ text: 'Person rule before the house.', tier: 'rule', roles: ['dev'], asPerson: true });
  const mixed = block('dev', { repo: null, title: 'x', text: 'y' }).text;
  assert.ok(mixed.indexOf('Person rule before') < mixed.indexOf(HOUSE[0]), 'the person\'s rule first');
  for (const l of lessons.list()) if (HOUSE.includes(l.text)) assert.strictEqual(l.source, 'session');
});

test('a house rule stored with source person is made a session rule by the next brief, and a person\'s own rule stays', () => {
  const rows = fs.readFileSync(lessons.FILE, 'utf8').trim().split('\n').map((x) => JSON.parse(x));
  for (const r of rows) if (r.seen[0].ticket && /^seed:/.test(r.seen[0].ticket)) r.source = 'person';
  fs.writeFileSync(lessons.FILE, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  lessons.load();
  assert.ok(lessons.list().some((l) => l.source === 'person' && HOUSE.includes(l.text)), 'the control: stored as person');
  block();
  for (const l of lessons.list()) assert.strictEqual(l.source, HOUSE.includes(l.text) ? 'session' : l.source);
  assert.ok(lessons.list().every((l) => !HOUSE.includes(l.text) || l.source === 'session'));
  assert.strictEqual(lessons.list().find((l) => l.text === 'Person rule before the house.').source, 'person');
});
