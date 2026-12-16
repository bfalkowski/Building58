// The Huddle (office/office.js, WebGL off): everyone walks to the lounge for about a minute, working
// sessions included, and then goes back to what they were doing. The Lead takes the armchair, three
// people the couch, the rest stand on the rug facing the couch, clear of each other and of the furniture.
// Someone waiting on you keeps a hand up. No session is touched.
import test from 'node:test';
import assert from 'node:assert';
import { office, pageTest, until } from './page.ts';

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;

// The lounge's solid parts (x0, x1, z0, z1): the couch, the coffee table and the armchair. The lamp is a circle.
const SOLIDS = [[4.12, 6.38, 0.38, 1.32], [4.7, 5.8, 1.92, 2.48], [3.44, 4.26, 2.8, 3.6]], LAMP = [6.72, 0.5, 0.25];
const SIT_SPOTS = /^(couch-\d|armchair)$/;

const look = (p) => p.page.evaluate(() => {
  const s = window.run.state();
  return { huddle: s.huddle, people: s.workers.filter((w) => w.present).map((w) => Object.assign({ id: w.id, status: w.status, doing: w.doing, lead: w.lead }, window.run.debug(w.id))) };
});

// Makes n people present: a person given work is at their desk, and extras are in the room only while they work.
async function fillRoom(p, n) {
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate((count) => Promise.all(window.run.state().workers.slice(0, count).map((w, i) => window.run.do({ action: 'work', who: w.id, label: 'task ' + i }))), n);
  await p.page.evaluate(() => window.run.speed({ value: 8 }));
  await until(p, (count) => window.run.state().workers.filter((w) => w.present).length >= count && window.run.state().workers.filter((w) => w.present).every((w) => { const d = window.run.debug(w.id); return d.seated && d.step && d.step.t === 'act'; }), n);
}

pageTest('a huddle of nine sends everyone to the lounge, the busy and the waiting too, then back', get, async (p) => {
  await p.open();
  const page = p.page;
  await fillRoom(p, 9);
  const ids = (await look(p)).people.map((w) => w.id);
  assert.strictEqual(ids.length, 9, 'nine people are in the room');
  const leadId = (await look(p)).people.find((w) => w.lead).id;
  const [busyA, busyB] = ids.filter((id) => id !== leadId);
  await page.evaluate(([a, b]) => Promise.all([window.run.do({ action: 'work', who: a, label: 'dev work' }), window.run.do({ action: 'work', who: b, label: 'dev work' })]), [busyA, busyB]);
  await page.evaluate(() => window.run.do({ action: 'work', who: window.run.state().workers.find((w) => w.lead).id, label: 'lead work' }));
  await page.evaluate(() => window.run.do({ action: 'waiting', message: 'Allow Bash?' }));
  await until(p, (list) => list.every((id) => { const d = window.run.debug(id); return d.seated && d.step && d.step.t === 'act'; }), [busyA, busyB, leadId]);
  const before = await look(p);
  const desks = Object.fromEntries(before.people.map((w) => [w.id, w.spot]));

  const r = await page.evaluate(() => window.run.do({ action: 'huddle' }));
  assert.ok(r.ok && r.gathered.length === 9, 'all nine are sent: ' + JSON.stringify(r));
  assert.ok(r.huddle.secondsLeft > 45 && r.huddle.secondsLeft <= 61, 'it lasts about a minute: ' + r.huddle.secondsLeft);
  await until(p, () => window.run.state().workers.filter((w) => w.present).every((w) => { const d = window.run.debug(w.id); return /^(couch-|armchair|huddle-)/.test(d.spot) && d.step && d.step.t === 'act' && d.step.el > 0.3; }));
  const there = await look(p);
  const byId = Object.fromEntries(there.people.map((w) => [w.id, w]));

  assert.strictEqual(byId[leadId].spot, 'armchair', 'the Lead takes the armchair');
  const seated = there.people.filter((w) => SIT_SPOTS.test(w.spot));
  assert.strictEqual(seated.length, 4, 'three on the couch and one in the armchair');
  assert.strictEqual(new Set(there.people.map((w) => w.spot)).size, 9, 'nobody shares a place');
  for (const w of there.people) {
    assert.strictEqual(w.doing === 'At the huddle' || w.status === 'waiting', true, w.id + ' is at the huddle: ' + w.doing);
    assert.strictEqual(w.seated, SIT_SPOTS.test(w.spot), w.id + ' sits on the seats and stands elsewhere');
  }
  // Standing people are apart from each other and clear of the furniture.
  const standing = there.people.filter((w) => !SIT_SPOTS.test(w.spot));
  for (const w of standing) {
    const [x, z] = w.pos;
    for (const [x0, x1, z0, z1] of SOLIDS) assert.ok(x < x0 - 0.25 || x > x1 + 0.25 || z < z0 - 0.25 || z > z1 + 0.25, w.id + ' stands in the furniture at ' + w.pos);
    assert.ok(Math.hypot(x - LAMP[0], z - LAMP[1]) > LAMP[2] + 0.25, w.id + ' stands in the lamp');
    for (const v of standing) if (v !== w) assert.ok(Math.hypot(x - v.pos[0], z - v.pos[1]) >= 0.5, w.id + ' and ' + v.id + ' overlap');
    assert.ok(x > 3.75 && x < 6.75 && z > 0.55 && z < 4.15, w.id + ' is on the rug: ' + w.pos);
  }
  // Facing the couch: from each standing person, the couch's middle is within a quarter turn of where they look.
  for (const w of standing) {
    const want = Math.atan2(5.25 - w.pos[0], 1.0 - w.pos[1]);
    const off = Math.abs(Math.atan2(Math.sin(w.yaw - want), Math.cos(w.yaw - want)));
    assert.ok(off < 0.5, w.id + ' faces ' + w.yaw + ', not the couch (' + want.toFixed(2) + ')');
  }
  // Their sessions keep going: the busy are still working, the Lead is still waiting, and the hand stays up.
  assert.strictEqual(byId[busyA].status, 'working');
  assert.strictEqual(byId[busyB].status, 'working');
  assert.strictEqual(byId[leadId].status, 'waiting');
  assert.strictEqual(await page.evaluate(() => window.run.state().waitingOnYou.length), 1);
  assert.deepStrictEqual(there.huddle.gathered.sort(), ids.slice().sort());

  // A second press adds time and sends nobody twice.
  const again = await page.evaluate(() => window.run.do({ action: 'huddle' }));
  assert.deepStrictEqual(again.gathered, []);

  // Ending it sends everyone back: the busy to their desks and typing, the waiting Lead to hers.
  await page.evaluate(() => window.run.do({ action: 'huddle', on: false }));
  assert.strictEqual(await page.evaluate(() => window.run.state().huddle.on), false);
  await until(p, (list) => list.every((id) => { const d = window.run.debug(id); return d.seated && d.step && d.step.t === 'act' && !/^(couch-|armchair|huddle-)/.test(d.spot); }), [busyA, busyB, leadId]);
  const home = await look(p);
  for (const id of [busyA, busyB, leadId]) assert.strictEqual(home.people.find((w) => w.id === id).spot, desks[id], id + ' is at their desk');
  assert.strictEqual(home.people.find((w) => w.id === busyA).status, 'working');
  assert.strictEqual(home.people.find((w) => w.id === leadId).status, 'waiting');
  await until(p, (list) => list.every((id) => { const d = window.run.debug(id); return d.seated && !/^(couch-|armchair|huddle-)/.test(d.spot) && d.step && d.step.t === 'act'; }), ids);
  assert.deepStrictEqual((await look(p)).people.map((w) => w.spot).sort(), Object.values(desks).sort(), 'all nine are at their own desks');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a huddle of the few people already in the room sends them to the lounge and ends by itself', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  await page.evaluate(() => window.run.speed({ value: 8 }));
  const present = (await look(p)).people;
  const keep = present[0].id;
  const r = await page.evaluate(() => window.run.do({ action: 'huddle' }));
  assert.ok(r.ok && r.gathered.includes(keep));
  await until(p, (id) => { const d = window.run.debug(id); return /^(couch-|armchair|huddle-)/.test(d.spot) && d.step && d.step.t === 'act'; }, keep);
  await page.evaluate(() => window.run.do({ action: 'huddle', on: false }));
  await until(p, (id) => { const d = window.run.debug(id); return d.step && d.step.t === 'act' && !/^(couch-|armchair|huddle-)/.test(d.spot); }, keep);

  // A short one ends by itself and sends them back.
  await page.evaluate(() => window.run.do({ action: 'huddle', seconds: 5 }));
  await until(p, () => !window.run.state().huddle.on);
  await until(p, (id) => { const d = window.run.debug(id); return d.step && d.step.t === 'act' && !/^(couch-|armchair|huddle-)/.test(d.spot); }, keep);
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a huddle refuses odd values and does not run during a party', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  const bad = await page.evaluate(() => Promise.all([0, 'yes', ['true']].map((on) => window.run.do({ action: 'huddle', on }))));
  assert.ok(bad.every((r) => !r.ok && r.error === 'bad_param'));
  const short = await page.evaluate(() => window.run.do({ action: 'huddle', seconds: 2 }));
  assert.strictEqual(short.error, 'bad_param');
  await page.evaluate(() => window.run.do({ action: 'party', on: true }));
  const during = await page.evaluate(() => window.run.do({ action: 'huddle' }));
  assert.strictEqual(during.error, 'busy');
  await page.evaluate(() => window.run.do({ action: 'party', on: false }));
  await until(p, () => !window.run.state().party.on);
  await page.evaluate(() => window.run.do({ action: 'huddle' }));
  assert.strictEqual(await page.evaluate(() => window.run.state().huddle.on), true);
  const noParty = await page.evaluate(() => window.run.do({ action: 'party', on: true }));
  assert.strictEqual(noParty.error, 'busy');
  assert.deepStrictEqual(p.errors.filter((e) => !/status of 4/.test(e)), []);
});
