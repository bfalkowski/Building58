// Ping pong through the room's idle action (office/office.js), and the trailer's ping pong shot
// (office/trailer.js), WebGL off. Someone sent to do something else ends their game, so nobody rallies
// alone.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import assert from 'node:assert';
import test from 'node:test';
const { office, pageTest, until, watch } = require('./page.ts');

let o;
test.before(async () => { o = await office(); });
test.after(() => o && o.stop());
const get = () => o;

const PLAYING = 'Playing ping pong';
// Who is in a game: the room's own flag, set when a game starts and cleared in the same call that ends it. A
// partner's label, spot and step lag the end by a frame, so they are not a way to tell.
const playing = (p) => p.page.evaluate(() => window.run.state().workers.filter((w) => window.run.debug(w.id).pingpong).map((w) => w.id).sort());
const atTable = (p, id, spot) => until(p, ([who, key, label]) => {
  const d = window.run.debug(who), w = window.run.state().workers.find((x) => x.id === who);
  return d && d.spot === key && d.step && d.step.t === 'act' && w.doing === label;
}, [id, spot, PLAYING]);

pageTest('someone sent to their desk ends their game, so the other player leaves the table', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => { window.run.cast(); window.run.speed({ value: 8 }); });
  const r = await p.page.evaluate(() => window.run.idle({ who: 'sam', do: 'pingpong' }));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const partner = await p.page.evaluate(() => window.run.state().workers.find((w) => w.id !== 'sam' && w.doing === 'Playing ping pong').id);
  await atTable(p, 'sam', 'pp-w');
  await atTable(p, partner, 'pp-e');
  // At normal speed a game lasts 37 to 57 seconds, so for the next few seconds the game can end only
  // because Sam left. The partner may start a new game with someone else, but nobody plays alone.
  // Sam goes to his own desk, which is always free: the window or the couch can be full and refuse.
  await p.page.evaluate((id) => { (window as any).__partner = id; }, partner);
  const away = await p.page.evaluate(() => { window.run.speed({ value: 1 }); return window.run.idle({ who: 'sam', do: 'desk' }); });
  assert.strictEqual(away.ok, true, JSON.stringify(away));
  const seen = await watch(p, () => {
    const players = window.run.state().workers.filter((w) => window.run.debug(w.id).pingpong).map((w) => w.id).sort();
    if (players.length === 1) return { bad: 'one person plays alone: ' + players.join(', ') };
    return { done: !players.includes('sam') && window.run.debug((window as any).__partner).spot !== 'pp-e' };
  }, null, 90000);
  assert.strictEqual(seen.bad, undefined, seen.bad);
  assert.ok(!(await playing(p)).includes('sam'), 'Sam left the game');
  assert.deepStrictEqual(p.errors, []);
});

pageTest('a game ends for both players in the same call that sends one away', get, async (p) => {
  await p.open();
  await p.page.evaluate(() => window.run.ready());
  await p.page.evaluate(() => { window.run.cast(); window.run.speed({ value: 8 }); });
  const r = await p.page.evaluate(() => window.run.idle({ who: 'sam', do: 'pingpong' }));
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  const during = await playing(p);
  assert.strictEqual(during.length, 2, 'two people are in the game: ' + during);
  assert.ok(during.includes('sam'));
  const after = await p.page.evaluate(() => {
    window.run.idle({ who: 'sam', do: 'desk' });
    return window.run.state().workers.filter((w) => window.run.debug(w.id).pingpong).map((w) => w.id);
  });
  assert.deepStrictEqual(after, []);
  assert.deepStrictEqual(p.errors, []);
});
