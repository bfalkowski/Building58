// Settings, Room, 3D view: Live or Frozen (office/view3d.js), drawn in software. Frozen, the page shows one
// picture of the room, frees the WebGL context and the scene, draws no frame, closes the terminal screens
// the person did not open, and keeps the Board, a session panel and typing working. Live builds the room
// again. A page loaded frozen never builds the room. No button over the scene covers another, and the room
// tabs hang under the scene, outside it.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
import { makeRepo } from '../helpers.ts';
const { office, pageTest, SOFTWARE, frames } = require('./page.ts');

let o;
test.before(async () => { o = await office({ webgl: true }); });
test.after(() => o && o.stop());
const get = () => o;

const watch = (p, frozen?) => p.page.addInitScript((startFrozen) => {
  if (startFrozen) { try { localStorage.setItem('office.view3d', 'frozen'); } catch (e) { void e; } }
  (window as any).__raf = 0; (window as any).__draws = 0; (window as any).__gl = [];
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => { if (f.name === 'frame') (window as any).__raf++; return raf(f); };
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const gl = getContext.call(this, type, ...rest);
    if (gl && /webgl/.test(type) && !(window as any).__gl.includes(gl)) (window as any).__gl.push(gl);
    return gl;
  };
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) { const f = C && C.prototype[k]; if (f) C.prototype[k] = function () { (window as any).__draws++; return f.apply(this, arguments); }; }
  (window as any).__streams = [];
  const ES = window.EventSource;
  window.EventSource = class extends ES { constructor(u, opt) { super(u, opt); (window as any).__streams.push(this); } };
}, !!frozen);

const screens = (p) => p.page.evaluate(() => (window as any).__streams.filter((s) => s.readyState !== 2 && /\/terminals\/[0-9a-f]+\/stream/.test(s.url)).length);
const contexts = (p) => p.page.evaluate(() => ({ made: (window as any).__gl.length, lost: (window as any).__gl.filter((g) => g.isContextLost()).length }));
const choose = async (p, value) => {
  await p.page.click('#cc-settings');
  await p.page.evaluate(() => window.settingsTabs.show('room'));
  await p.page.selectOption('#set-view3d', value);
  await p.page.click('#settings-close');
};
const startWorker = async (p) => {
  await p.page.fill('#cc-cwd', makeRepo(o.R.home, 'freeze-repo-' + Math.random().toString(36).slice(2, 8)));
  await p.page.click('#cc-start');
  await p.page.locator('#cc-status[data-state="on"]', { hasText: /^Running in / }).waitFor();
  await p.page.locator('#cc-term .xterm-rows', { hasText: 'child session:' }).waitFor();
};

pageTest('Frozen frees the room: the WebGL context is lost, the scene holds no meshes, no frame is drawn, and Live builds it again', get, async (p) => {
  await watch(p);
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  await page.waitForFunction(() => (window as any).__draws > 0);
  assert.ok((await page.evaluate(() => window.officeView3d.info().meshes)) > 100, 'live, the scene holds the room');
  assert.deepStrictEqual(await contexts(p), { made: 1, lost: 0 });
  await startWorker(p);
  assert.strictEqual(await screens(p), 1, 'the terminal the person started streams');
  await page.locator('#board summary, #board button.fold').first().click().catch(() => {});

  await choose(p, 'frozen');
  await page.waitForFunction(() => window.officeView3d.mode() === 'frozen');
  const info = await page.evaluate(() => window.officeView3d.info());
  assert.strictEqual(info.room, false, 'no room is drawn');
  assert.strictEqual(info.meshes, 0, 'the scene holds no meshes');
  assert.ok(info.last.meshes > 100 && info.last.contextLost === true, 'the room that went held meshes, and its context was lost: ' + JSON.stringify(info.last));
  assert.deepStrictEqual(await contexts(p), { made: 1, lost: 1 }, 'every WebGL context is lost');
  assert.strictEqual(await page.locator('#world-still').isVisible(), true, 'a flat picture of the room stands in');
  assert.match(await page.getAttribute('#world-still', 'src'), /^data:image\/jpeg/);
  assert.strictEqual(await page.locator('#world').count(), 1);
  assert.strictEqual(await page.locator('#world').isVisible(), false, 'the canvas is out of the way');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('office.view3d')), 'frozen');
  const frames0 = await page.evaluate(() => [(window as any).__raf, (window as any).__draws]);
  await page.evaluate(() => new Promise<any>((r) => setTimeout(r, 1500)));
  assert.deepStrictEqual(await page.evaluate(() => [(window as any).__raf, (window as any).__draws]), frames0, 'no frame is asked for or drawn while frozen');
  assert.strictEqual(await page.locator('.navpad').count(), 0, 'no camera pad over a picture');

  const state = await page.evaluate(() => window.run.state());
  assert.ok(state.workers.some((w) => w.session && w.session.terminal), 'the session still has its person');
  assert.strictEqual(await screens(p), 1, 'the terminal the person opened stays open');
  await page.click('#cc-term');
  await page.keyboard.type('typed while frozen');
  await page.keyboard.press('Enter');
  await page.locator('#cc-term .xterm-rows', { hasText: 'GOT[typed while frozen]' }).waitFor();
  assert.ok((await page.evaluate(() => window.run.events().length)) > 0, 'the events kept coming');

  await choose(p, 'live');
  await page.waitForFunction(() => window.officeView3d.mode() === 'live');
  await page.waitForFunction(() => (window as any).__gl.length === 2 && (window as any).__draws > 0);
  const before = await page.evaluate(() => (window as any).__draws);
  await page.waitForFunction((n) => (window as any).__draws > n, before);
  assert.deepStrictEqual(await contexts(p), { made: 2, lost: 1 }, 'the new room has its own context');
  assert.ok((await page.evaluate(() => window.officeView3d.info().meshes)) > 100, 'the scene holds the room again');
  assert.strictEqual(await page.locator('#world-still').isVisible(), false);
  assert.ok(await page.evaluate(() => window.run.state().workers.some((w) => w.session && w.session.terminal)), 'the session kept its person');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('office.view3d')), null);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('Frozen closes a terminal screen the person did not open, and the Board still works', get, async (p) => {
  const t = (await o.R.call('POST', '/terminals', { cwd: makeRepo(o.R.home, 'freeze-restore') })).body;
  assert.ok(t.ok, 'a session is running before the page opens');
  await watch(p);
  await p.open();
  const page = p.page;
  await page.locator('#cc-term .xterm-rows', { hasText: 'child session:' }).waitFor();
  assert.strictEqual(await screens(p), 1, 'the page opened the session it remembered');
  await choose(p, 'frozen');
  await page.waitForFunction(() => window.officeView3d.mode() === 'frozen');
  assert.strictEqual(await screens(p), 0, 'no screen streams that no panel was opened for');
  await page.locator('#board > header button.fold').click();
  await page.locator('#board-cols h3').first().waitFor({ state: 'attached' });
  await page.evaluate(() => window.run.ready());
  assert.deepStrictEqual(p.errors, []);
  await o.R.call('POST', '/terminals/' + t.id + '/stop', {});
}, SOFTWARE);

pageTest('a page loaded frozen builds no room and opens no screen until a panel is opened', get, async (p) => {
  const t = (await o.R.call('POST', '/terminals', { cwd: makeRepo(o.R.home, 'freeze-load') })).body;
  assert.ok(t.ok);
  await watch(p, true);
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  assert.strictEqual(await page.evaluate(() => window.officeView3d.mode()), 'frozen');
  assert.deepStrictEqual(await contexts(p), { made: 0, lost: 0 }, 'no WebGL context was ever made');
  assert.deepStrictEqual(await page.evaluate(() => [(window as any).__raf, (window as any).__draws]), [0, 0], 'no frame was asked for or drawn');
  assert.strictEqual(await page.evaluate(() => window.officeView3d.info().meshes), 0);
  assert.strictEqual(await screens(p), 0, 'no terminal screen is open');
  assert.strictEqual(await page.locator('#world-frozen').isVisible(), true);
  await page.waitForFunction(() => window.run.state().workers.some((w) => w.session && w.session.terminal));
  assert.strictEqual(await screens(p), 0, 'the session has its person, and still no screen');
  await page.evaluate(() => { const w = window.run.state().workers.find((x) => x.session && x.session.terminal); window.dispatchEvent(new CustomEvent('office:pick', { detail: { who: w.id, keep: true } })); });
  await page.locator('#cc-term .xterm-rows', { hasText: 'child session:' }).waitFor();
  assert.strictEqual(await screens(p), 1, 'opening a panel opens its screen');
  assert.deepStrictEqual(await contexts(p), { made: 0, lost: 0 });

  await choose(p, 'live');
  await page.waitForFunction(() => window.officeView3d.mode() === 'live' && (window as any).__draws > 0);
  assert.deepStrictEqual(await contexts(p), { made: 1, lost: 0 });
  await o.R.call('POST', '/terminals/' + t.id + '/stop', {});
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('a task, a listener and the event numbers survive Frozen and Live, and work done while frozen is there after', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  const who = await page.evaluate(() => window.run.state().workers.find((w) => !w.lead).id);
  await page.evaluate((id) => {
    (window as any).__seen = [];
    window.run.on('*', (e) => (window as any).__seen.push(e.type));
    return window.run.do({ action: 'work', who: id, label: 'Ship it' });
  }, who);
  const worker = () => page.evaluate((id) => { const w = window.run.state().workers.find((x) => x.id === id); return { status: w.status, task: w.task && w.task.label, present: w.present }; }, who);
  assert.deepStrictEqual(await worker(), { status: 'working', task: 'Ship it', present: true });

  await choose(p, 'frozen');
  await page.waitForFunction(() => window.officeView3d.mode() === 'frozen');
  assert.deepStrictEqual(await worker(), { status: 'working', task: 'Ship it', present: true }, 'the task came across');
  const seq = await page.evaluate(() => window.run.events().slice(-1)[0].seq);
  await page.evaluate((id) => window.run.do({ action: 'activity', who: id, text: 'edited a file while frozen', kind: 'edit' }), who);
  await page.evaluate((id) => window.run.do({ action: 'say', who: id, text: 'still here' }), who);
  assert.ok((await page.evaluate(() => window.run.events().slice(-1)[0].seq)) > seq, 'a frozen room still numbers its events');

  await choose(p, 'live');
  await page.waitForFunction(() => window.officeView3d.mode() === 'live');
  assert.deepStrictEqual(await worker(), { status: 'working', task: 'Ship it', present: true });
  await page.evaluate((id) => window.run.do({ action: 'done', who: id }), who);
  assert.strictEqual((await worker()).status, 'idle');
  const seen = await page.evaluate(() => (window as any).__seen);
  assert.ok(seen.includes('worker.assigned') && seen.includes('worker.finished'), 'a listener set before Frozen heard the events after Live: ' + seen);
  const seqs = await page.evaluate(() => window.run.events().map((e) => e.seq));
  assert.deepStrictEqual(seqs, [...new Set<any>(seqs)].sort((x, y) => x - y), 'no event number repeats or goes back');
  assert.strictEqual((await page.evaluate(() => window.run.state().done.filter((d) => d.label === 'Ship it').length)), 1);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);

pageTest('no button over the scene covers another', get, async (p) => {
  await p.open();
  const page = p.page;
  await page.evaluate(() => window.run.ready());
  await page.locator('.navpad').waitFor();
  const check = () => page.evaluate(() => {
    const stage = document.getElementById('stage');
    const buttons = [...stage.querySelectorAll('button')].filter((b) => b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden');
    const boxes = buttons.map((b) => ({ name: b.id || b.getAttribute('aria-label') || b.textContent, r: b.getBoundingClientRect(), b }));
    const overlaps = [], covered = [];
    for (let i = 0; i < boxes.length; i++) {
      const { r, b, name } = boxes[i], at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!(at === b || b.contains(at))) covered.push(name);
      for (let j = i + 1; j < boxes.length; j++) { const s = boxes[j].r; if (r.left < s.right && s.left < r.right && r.top < s.bottom && s.top < r.bottom) overlaps.push([name, boxes[j].name]); }
    }
    return { count: buttons.length, overlaps, covered };
  });
  const live = await check();
  assert.ok(live.count >= 8, 'the pad\'s buttons are all counted: ' + live.count);
  assert.deepStrictEqual([live.overlaps, live.covered], [[], []]);
  const tabs = await page.evaluate(() => {
    const stage = document.getElementById('stage').getBoundingClientRect();
    return [...document.querySelectorAll('#room-tabs [role="tab"]')].map((t) => ({ id: t.id, top: t.getBoundingClientRect().top, under: stage.bottom }));
  });
  assert.deepStrictEqual(tabs.map((t) => t.id), ['room-main', 'room-exec', 'room-office'], 'the three room tabs show');
  for (const t of tabs) assert.ok(t.top >= t.under - 1, t.id + ' is under the scene, not over it: ' + JSON.stringify(t));
  await page.evaluate(() => window.run.view('office'));
  await frames(p);
  const office = await check();
  assert.deepStrictEqual([office.overlaps, office.covered], [[], []]);
  assert.deepStrictEqual(p.errors, []);
}, SOFTWARE);
