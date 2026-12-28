// The christmas edition on the room page (office/figures.js, office/office.js), drawn in software. Each desk is an
// elf in its person's color, the manager is Santa, and the Christmas decorations are up on a day far from Christmas.
// The people and robots editions are as they were. The pictures of the room, the elves and Santa go to
// test-results/browser/ (or BROWSER_ARTIFACTS), and are checked by eye: hats, ears and the beard sit right, and
// nothing clips through a chair or a desk.
import fs from 'fs';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest, until, SOFTWARE } from './page.ts';

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());
const get = () => o;
const PICTURES = path.resolve(process.env.BROWSER_ARTIFACTS || path.join(import.meta.dirname, '..', '..', '..', 'test-results', 'browser'));
const SEPTEMBER = new Date(2026, 8, 1, 12, 0);

async function open(p, edition, day = SEPTEMBER) {
  await p.page.clock.setFixedTime(day);
  await p.page.goto(o.address + '&edition=' + edition);
  await p.page.locator('#relay-status[data-state="on"]').waitFor();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => window.run.cast());
  return p.page.evaluate(() => window.run.state());
}
const kinds = (s) => s.workers.map((w) => w.figure.kind);

pageTest('edition christmas draws each desk as an elf in its person\'s color, the manager as Santa, and the decorations on 1 September', get, async (p) => {
  const s = await open(p, 'christmas');
  assert.strictEqual(s.edition, 'christmas');
  assert.deepStrictEqual([...new Set(kinds(s))], ['elf']);
  for (const w of s.workers) assert.strictEqual(w.figure.color, w.color, w.id + ' wears its person\'s color');
  assert.strictEqual(new Set(s.workers.map((w) => w.figure.color)).size, s.workers.length, 'people stay told apart');
  assert.strictEqual(s.manager.figure, 'santa');
  assert.strictEqual(s.holiday.showing, 'christmas', '1 September is far from Christmas');
  await p.page.evaluate(() => window.run.holiday('off'));
  assert.strictEqual((await p.page.evaluate(() => window.run.state())).holiday.showing, null, 'turned off, they are off');
  await p.page.evaluate(() => window.run.holiday('on'));
  assert.strictEqual((await p.page.evaluate(() => window.run.state())).holiday.showing, 'christmas');
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('the people and robots editions are unchanged: their figures, and no decorations on 1 September, Christmas ones on 20 December', get, async (p) => {
  for (const [edition, kind, manager] of [['people', 'person', 'person'], ['robots', 'robot', 'person']]) {
    const s = await open(p, edition);
    assert.deepStrictEqual([s.edition, ...new Set(kinds(s)), s.manager.figure, s.holiday.showing], [edition, kind, manager, null], edition);
  }
  for (const edition of ['people', 'robots']) {
    const s = await open(p, edition, new Date(2026, 11, 20, 12, 0));
    assert.deepStrictEqual([s.edition, s.holiday.showing, s.holiday.preview], [edition, 'christmas', null], edition + ' decorates from 14 days before Christmas, as it did');
  }
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('pictures of the christmas room: the room, the desks, an elf at its desk and Santa at his', get, async (p) => {
  fs.mkdirSync(PICTURES, { recursive: true });
  await open(p, 'christmas');
  const people = ['lead', 'priya', 'marcus', 'june', 'theo', 'ines', 'sam'];
  await p.page.evaluate((who) => { window.run.do({ action: 'speed', value: 8 }); who.forEach((id) => window.run.do({ action: 'work', who: id })); }, people);
  await until(p, (who) => who.every((id) => window.run.debug(id).seated), people);
  const shoot = async (name) => { await p.page.waitForTimeout(500); await p.page.locator('canvas').first().screenshot({ path: path.join(PICTURES, 'christmas-' + name + '.png') }); };
  const close = (who, side, lift, back) => p.page.evaluate(([id, side, lift, back]) => {
    const w = window.run.where(id), f = w.facing;
    window.run.direct({ pos: [w.at[0] + f[0] * back + f[2] * side, w.at[1] + lift, w.at[2] + f[2] * back - f[0] * side], target: [w.at[0], w.at[1] - 0.25, w.at[2]], fov: 35, key: 1.5 });
  }, [who, side, lift, back]);
  for (const view of ['home', 'desks', 'lead', 'board']) { await p.page.evaluate((v) => window.run.view(v), view); await shoot(view); }
  await close('priya', 1.1, 0.25, 0.5); await shoot('elf');
  await p.page.evaluate(() => window.run.view('office'));
  await p.page.evaluate(() => window.run.direct({ pos: [2.0, 14 + 1.9, -2.4], target: [2.04, 14 + 1.2, -4.1], fov: 35, key: 1.5 }));
  await shoot('santa');
  for (const name of ['home', 'desks', 'lead', 'board', 'elf', 'santa']) assert.ok(fs.statSync(path.join(PICTURES, 'christmas-' + name + '.png')).size > 5000, name);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);
