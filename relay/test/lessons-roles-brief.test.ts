// The lessons block in the PM's brief, the PM's check brief and the Lead's brief, and the counts of the Metrics Lessons
// card (ticket 1485): each brief carries the block with Use lessons on and none with it off, a retired lesson never goes
// in, the block is typed again with each later brief (a refresh), and the ids kept on the holder are the ids in the text.
import fs from 'fs';
import os from 'os';
import path from 'path';
import vm from 'vm';
import test from 'node:test';
import assert from 'node:assert';

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-lessons-roles-')));
Object.assign(process.env, { HOME: home, RELAY_STATE_DIR: home });
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
const lessons = await import('../lessons.ts');
const { pmBrief, standingBrief } = await import('../pm-brief.ts');
const { checkBrief } = await import('../pm-check-brief.ts');
const { leadBrief } = await import('../lead-brief.ts');

const post = (body) => { const [status, out] = lessons.add(body, true); assert.ok(status < 300, JSON.stringify(out)); return out.lesson.id; };
const ticket = { id: '7', status: 'ready', priority: 'normal', title: 'Add the export button', body: 'The page gets a button that downloads a CSV.', blockedBy: [] };
const about = { repo: 'o/r', title: ticket.title, text: ticket.body };
const idsIn = (text) => [...text.matchAll(/ (L-\d+) /g)].map((m) => m[1]);

const ruleId = post({ text: 'Zebra rule for the PM and the Lead.', tier: 'rule', roles: ['pm', 'lead'], asPerson: true });
const findingId = post({ text: 'Export buttons forget the header row.', tier: 'finding', roles: ['pm'] });
const devOnly = post({ text: 'Dev only rule about export.', tier: 'rule', roles: ['dev'], asPerson: true });
const retiredId = post({ text: 'Retired rule about export.', tier: 'rule', roles: ['pm', 'lead'], asPerson: true });
lessons.change(retiredId, { retire: 'check merged in ticket 9' });

const briefs = (holder) => {
  const lead = holder.lead = {} as any, pm = {} as any, check = {} as any, standing = {} as any;
  const mk = (role, h, a) => lessons.blockFor(role, h, a);
  return {
    pm: pmBrief({ idea: 'An idea.', mayOrder: false, notes: '', cli: '/r/ticket.ts', skills: '', lessons: mk('pm', pm, about) }),
    standing: standingBrief({ mayOrder: false, notes: '', cli: '/r/ticket.ts', skills: '', lessons: mk('pm', standing, { repo: 'o/r' }) }),
    check: checkBrief({ ticket, all: [ticket], rung: 1, cli: '/r/ticket.ts', minutes: 5, lessons: mk('pm', check, about) }),
    lead: leadBrief('/r/relay', { lessons: mk('lead', lead, { repo: 'o/r' }) }),
    holders: { pm, standing, check, lead }
  };
};

test('with the switch on each brief carries the block, a retired or other-role lesson never goes in, and the ids kept are the ids typed', () => {
  const b = briefs({});
  for (const name of ['pm', 'standing', 'check', 'lead']) {
    assert.match(b[name], /Lessons: mistakes the room has seen/, name);
    assert.ok(b[name].includes('Zebra rule for the PM and the Lead.'), name);
    assert.ok(!b[name].includes('Retired rule'), name + ' has a retired lesson');
    assert.ok(!b[name].includes('Dev only rule'), name + ' has a lesson for another role');
    const kept = b.holders[name].lessonBriefs;
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(kept[0].brief, name === 'lead' ? 'lead' : 'pm');
    assert.deepStrictEqual(kept[0].ids, idsIn(b[name]), name + ' kept ids differ from the typed ones');
    assert.ok(!kept[0].ids.includes(retiredId) && !kept[0].ids.includes(devOnly), name);
  }
  assert.ok(b.pm.includes('Export buttons forget the header row.') && b.check.includes('Export buttons forget the header row.'), 'a finding that shares the ticket\'s words goes in');
  assert.ok(!b.standing.includes('Export buttons forget') && !b.lead.includes('Export buttons forget'), 'no ticket, no finding');
  assert.ok(b.holders.check.lessonBriefs[0].ids.includes(findingId) && b.holders.check.lessonBriefs[0].ids.includes(ruleId));
});

test('with the switch off no brief carries the block and nothing is kept', () => {
  process.env.RELAY_LESSONS = '0';
  try {
    const b = briefs({});
    for (const name of ['pm', 'standing', 'check', 'lead']) {
      assert.ok(!/Lessons: mistakes/.test(b[name]), name);
      assert.strictEqual(b.holders[name].lessonBriefs, undefined, name);
    }
  } finally { delete process.env.RELAY_LESSONS; }
});

test('a brief typed again after a refresh carries the block again, and the holder keeps each time', () => {
  const holder = {} as any;
  const first = lessons.blockFor('lead', holder, { repo: 'o/r' });
  const again = lessons.blockFor('lead', holder, { repo: 'o/r' });
  assert.ok(first && again === first);
  assert.strictEqual(holder.lessonBriefs.length, 2);
  assert.deepStrictEqual(holder.lessonBriefs[1].ids, idsIn(leadBrief('/r/relay', { lessons: again })));
  lessons.change(ruleId, { retire: 'check merged in ticket 10' });
  assert.ok(!lessons.blockFor('lead', holder, { repo: 'o/r' }).includes('Zebra rule'), 'a lesson retired since is not typed again');
});

test('one budget with the left-out count holds for the PM role', () => {
  for (let i = 0; i < 30; i++) post({ text: 'Filler rule number ' + i + ' that takes room.', tier: 'rule', roles: ['pm'], asPerson: true });
  const text = lessons.blockFor('pm', {}, about);
  assert.ok(Buffer.byteLength(text) <= 1500, String(Buffer.byteLength(text)));
  assert.match(text, /\d+ more lessons? (was|were) left out/);
});

test('the Metrics card counts open lessons, open lessons with a check ticket and lessons retired by a merged check from a made-up store', () => {
  const win: Record<string, any> = {};
  vm.runInThisContext('(function (window) {' + fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'office', 'metrics-lessons.js'), 'utf8') + '\n})')(win);
  const made = [
    { id: 'L-1', retired: null, check: null },
    { id: 'L-2', retired: null, check: '31' },
    { id: 'L-3', retired: null, check: '32' },
    { id: 'L-4', retired: { at: 'x', reason: 'check merged in ticket 30' }, check: '30' },
    { id: 'L-5', retired: { at: 'x', reason: 'not wanted' }, check: '33' },
    { id: 'L-6', retired: { at: 'x', reason: 'check merged in ticket 34' }, check: '34' }
  ];
  assert.deepStrictEqual(win.MetricsLessons.counts(made), { open: 3, checked: 2, retired: 2 });
  assert.deepStrictEqual(win.MetricsLessons.counts([]), { open: 0, checked: 0, retired: 0 });
  assert.deepStrictEqual(win.MetricsLessons.counts(null), { open: 0, checked: 0, retired: 0 });
});
