// The lessons store (relay/lessons.ts): a stopgap until a relay check merges. Only the person makes a rule, a
// session's lesson is a finding, a token that is not the person's cannot change one, a switch turns writing
// off, a lesson retires when its check ticket is done and not when it is rejected, the file survives a restart
// and a damaged line, and text with a key is refused.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
const { relay, sessionToken, until, makeRepo } = require('./helpers.ts');

const home = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-lessons-')));
const fileOf = (h) => path.join(h, '.office-world', 'lessons.jsonl');
const tokenOf = async (R, body) => {
  const s = (await R.call('POST', '/terminals', body)).body;
  return { 'X-Office-Token': await until(() => { try { return sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') };
};

test('the person\'s POST is a rule and a session\'s is a finding, a session cannot PATCH, and the COO and manager cannot write', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = makeRepo(R.home);
  const dev = await tokenOf(R, { cwd: repo });
  const manager = await tokenOf(R, { cwd: repo, role: 'manager', title: 'Manager' });
  const coo = await tokenOf(R, { cwd: repo, role: 'coo', title: 'COO' });

  const rule = await R.call('POST', '/lessons', { text: ' Run lint\nbefore the push. ', tier: 'rule', repo: 'o/r', roles: ['dev'], ticket: 'T-5', quote: 'lint failed in CI' });
  assert.strictEqual(rule.status, 201);
  assert.deepStrictEqual([rule.body.lesson.id, rule.body.lesson.text, rule.body.lesson.tier, rule.body.lesson.source, rule.body.lesson.repo, rule.body.lesson.roles], ['L-1', 'Run lint before the push.', 'rule', 'person', 'o/r', ['dev']]);
  assert.deepStrictEqual([rule.body.lesson.check, rule.body.lesson.cannotCheck, rule.body.lesson.retired], [null, false, null]);
  assert.deepStrictEqual([rule.body.lesson.seen.length, rule.body.lesson.seen[0].ticket, rule.body.lesson.seen[0].quote], [1, 'T-5', 'lint failed in CI']);

  const asked = await R.call('POST', '/lessons', { text: 'Name the ticket in the PR title.', tier: 'rule' }, dev);
  assert.strictEqual(asked.status, 201);
  assert.deepStrictEqual([asked.body.lesson.tier, asked.body.lesson.source, asked.body.lesson.repo, asked.body.lesson.roles], ['finding', 'session', 'all', ['all']], 'a session\'s rule is stored as a finding');

  const listed = await R.call('GET', '/lessons', undefined, dev);
  assert.deepStrictEqual(listed.body.lessons.map((l) => l.id), ['L-1', 'L-2'], 'a session lists');
  assert.strictEqual((await R.call('GET', '/lessons', undefined, manager)).status, 200, 'the manager lists');
  assert.strictEqual((await R.call('GET', '/lessons', undefined, coo)).status, 200, 'the COO lists');

  for (const [who, token] of [['dev', dev], ['manager', manager], ['coo', coo]]) {
    const patched = await R.call('PATCH', '/lessons/L-2', { tier: 'rule' }, token);
    assert.strictEqual(patched.status, 403, who + ' PATCH');
  }
  for (const [who, token] of [['manager', manager], ['coo', coo]]) assert.strictEqual((await R.call('POST', '/lessons', { text: 'A lesson.' }, token)).status, 403, who + ' POST');
  assert.strictEqual((await R.call('GET', '/lessons')).body.lessons[1].tier, 'finding', 'nothing changed');

  const made = await R.call('PATCH', '/lessons/L-2', { tier: 'rule', roles: ['dev', 'reviewer'], check: 'T-9' });
  assert.deepStrictEqual([made.status, made.body.lesson.tier, made.body.lesson.roles, made.body.lesson.check], [200, 'rule', ['dev', 'reviewer'], 'T-9'], 'the person makes it a rule');
  assert.strictEqual((await R.call('PATCH', '/lessons/L-9', { tier: 'rule' })).body.error, 'no_lesson');
  assert.strictEqual((await R.call('PATCH', '/lessons/L-2', { tier: 'law' })).status, 400);
  assert.strictEqual((await R.call('PATCH', '/lessons/L-2', { check: 'T-9', cannotCheck: true })).status, 400);
  const cannot = await R.call('PATCH', '/lessons/L-2', { cannotCheck: true });
  assert.deepStrictEqual([cannot.body.lesson.cannotCheck, cannot.body.lesson.check], [true, null], 'cannot check clears the check ticket');

  const again = await R.call('POST', '/lessons', { text: 'run LINT before the push.', repo: 'o/r', ticket: 'T-6' }, dev);
  assert.deepStrictEqual([again.status, again.body.repeated, again.body.lesson.id, again.body.lesson.seen.length, again.body.lesson.tier], [200, true, 'L-1', 2, 'rule'], 'the same text adds a sighting, and a session does not lower a rule');

  const filtered = async (q) => (await R.call('GET', '/lessons?' + q)).body.lessons.map((l) => l.id);
  assert.deepStrictEqual([await filtered('tier=rule'), await filtered('repo=o/r'), await filtered('role=reviewer'), await filtered('check=false'), await filtered('retired=true')], [['L-1', 'L-2'], ['L-1', 'L-2'], ['L-2'], ['L-1', 'L-2'], []]);
  assert.strictEqual((await R.call('GET', '/lessons?tier=law')).status, 400);

  const retired = await R.call('PATCH', '/lessons/L-1', { retire: 'The person judged it moot.' });
  assert.deepStrictEqual([retired.body.lesson.retired.reason, await filtered('retired=false')], ['The person judged it moot.', ['L-2']]);
  assert.strictEqual((await R.call('PATCH', '/lessons/L-1', { text: 'x' })).body.error, 'retired');
});

test('text with a key or a password is refused with 400 and nothing is written', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  for (const text of ['Use key ghp_' + 'a'.repeat(36) + ' for it.', 'The pass' + 'word = "hunter2hunter2" works.', 'sk-' + 'a'.repeat(30)]) {
    const r = await R.call('POST', '/lessons', { text });
    assert.deepStrictEqual([r.status, r.body.error], [400, 'holds_a_secret'], text);
  }
  const quoted = await R.call('POST', '/lessons', { text: 'A fine lesson.', quote: 'token ghp_' + 'b'.repeat(36) });
  assert.strictEqual(quoted.body.error, 'holds_a_secret', 'the quote is checked too');
  for (const text of ['', '   ', 'x'.repeat(301)]) assert.strictEqual((await R.call('POST', '/lessons', { text })).status, 400, 'text of ' + text.length);
  assert.strictEqual(fs.existsSync(fileOf(h)), false, 'nothing was written');
});

test('with Use lessons off, POST and PATCH answer 409 lessons_off and write nothing, and GET still lists', async (t) => {
  const h = home();
  fs.mkdirSync(path.dirname(fileOf(h)), { recursive: true });
  const line = JSON.stringify({ v: 1, id: 'L-1', text: 'Kept before.', tier: 'finding', repo: 'all', roles: ['all'], source: 'person', seen: [], check: null, cannotCheck: false, retired: null });
  fs.writeFileSync(fileOf(h), line + '\n');
  const R = await relay({ RELAY_LESSONS: '0' }, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const posted = await R.call('POST', '/lessons', { text: 'A lesson.' });
  const patched = await R.call('PATCH', '/lessons/L-1', { tier: 'rule' });
  assert.deepStrictEqual([posted.status, posted.body.error, patched.status, patched.body.error], [409, 'lessons_off', 409, 'lessons_off']);
  const listed = await R.call('GET', '/lessons');
  assert.deepStrictEqual([listed.status, listed.body.on, listed.body.lessons.map((l) => l.id)], [200, false, ['L-1']]);
  assert.strictEqual(fs.readFileSync(fileOf(h), 'utf8'), line + '\n', 'the file is as it was');
});

test('the store survives a restart, and a damaged line is set aside and kept while the rest still read', async (t) => {
  const h = home();
  fs.mkdirSync(path.dirname(fileOf(h)), { recursive: true });
  const good = { v: 1, id: 'L-1', text: 'Kept before.', tier: 'rule', repo: 'all', roles: ['all'], source: 'person', seen: [], check: null, cannotCheck: false, retired: null };
  const wrongVersion = JSON.stringify({ ...good, v: 2, id: 'L-7' });
  fs.writeFileSync(fileOf(h), JSON.stringify(good) + '\n{"v":1,"id":"L-2","text":\n' + wrongVersion + '\n' + JSON.stringify({ ...good, text: 'Kept before, edited.' }) + '\n');
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const listed = (await R.call('GET', '/lessons')).body.lessons;
  assert.deepStrictEqual(listed.map((l) => [l.id, l.text]), [['L-1', 'Kept before, edited.']], 'the last line of an id is the lesson, and the damaged ones are not read');
  const aside = fs.readdirSync(path.dirname(fileOf(h))).filter((n) => n.startsWith('lessons.jsonl.unreadable-'));
  assert.strictEqual(aside.length, 1);
  assert.deepStrictEqual(fs.readFileSync(path.join(path.dirname(fileOf(h)), aside[0]), 'utf8').trim().split('\n'), ['{"v":1,"id":"L-2","text":', wrongVersion], 'the damaged lines are kept');
  for (const l of fs.readFileSync(fileOf(h), 'utf8').trim().split('\n')) assert.strictEqual(JSON.parse(l).v, 1);

  const made = await R.call('POST', '/lessons', { text: 'A new one.', ticket: 'T-1' });
  assert.strictEqual(made.body.lesson.id, 'L-2');
  await R.kill();
  const R2 = await relay({}, h);
  t.after(async () => { await R2.kill(); });
  assert.deepStrictEqual((await R2.call('GET', '/lessons')).body.lessons.map((l) => [l.id, l.text, l.seen.length]), [['L-1', 'Kept before, edited.', 0], ['L-2', 'A new one.', 1]], 'both are there after the restart');
  assert.strictEqual(fs.readFileSync(fileOf(h), 'utf8').trim().split('\n').length, 3, 'a change is a new line');
});

test('a lesson retires when its check ticket is done, and stays as it was when the ticket is rejected', async (t) => {
  const h = home();
  const R = await relay({}, h);
  t.after(async () => { await R.kill(); await R.remove(); });
  const repo = makeRepo(R.home);
  const merged = (await R.call('POST', '/tickets', { title: 'A check that merges', repo })).body.ticket;
  const rejected = (await R.call('POST', '/tickets', { title: 'A check that is dropped', repo })).body.ticket;
  const other = (await R.call('POST', '/tickets', { title: 'Another ticket', repo })).body.ticket;
  await R.call('POST', '/lessons', { text: 'Lesson one.', check: merged.id });
  await R.call('POST', '/lessons', { text: 'Lesson two.', check: rejected.id });
  await R.call('POST', '/lessons', { text: 'Lesson three.', check: merged.id });
  await R.call('POST', '/lessons', { text: 'Lesson four.', check: other.id });

  await R.call('POST', '/tickets/' + rejected.id + '/move', { to: 'rejected' });
  assert.deepStrictEqual((await R.call('GET', '/lessons?retired=true')).body.lessons, [], 'a rejected check leaves the lesson');
  const done = await R.call('POST', '/tickets/' + merged.id + '/move', { to: 'done', pr: 'https://github.com/o/r/pull/32' });
  assert.strictEqual(done.body.ticket.status, 'done');
  const retired = (await R.call('GET', '/lessons?retired=true')).body.lessons;
  assert.deepStrictEqual(retired.map((l) => [l.id, l.retired.reason]), [['L-1', 'check merged in ticket ' + merged.id], ['L-3', 'check merged in ticket ' + merged.id]]);
  assert.deepStrictEqual((await R.call('GET', '/lessons?retired=false')).body.lessons.map((l) => l.id), ['L-2', 'L-4']);
  assert.deepStrictEqual((await R.call('GET', '/lessons?check=' + rejected.id)).body.lessons.map((l) => l.id), ['L-2']);
});

test('a Dev\'s, reviewer\'s, PM\'s and Lead\'s token lists and posts, the manager\'s only lists, and nobody but the key may PATCH', () => {
  const { tokenReaches } = require('../token-routes.ts');
  const agents = { dev: { role: null }, reviewer: { role: 'reviewer', reviewOf: 'pr' }, pm: { role: 'pm' }, lead: { lead: true }, manager: { role: 'manager' }, coo: { role: 'coo' }, security: { role: 'security' } };
  const reach = (who, method, rest) => tokenReaches(agents[who], method, rest, false);
  for (const who of Object.keys(agents)) assert.strictEqual(reach(who, 'GET', '/lessons'), true, who + ' lists');
  for (const who of Object.keys(agents)) assert.strictEqual(reach(who, 'PATCH', '/lessons/L-1'), false, who + ' PATCH');
  for (const who of ['dev', 'reviewer', 'pm', 'lead']) assert.strictEqual(reach(who, 'POST', '/lessons'), true, who + ' posts');
  for (const who of ['manager', 'coo', 'security']) assert.strictEqual(reach(who, 'POST', '/lessons'), false, who + ' does not post');
});
