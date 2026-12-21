// The room's 3D view, live or frozen (Settings, Room tab, 3D view). Live, office.js builds the room with
// its three.js scene. Frozen, the page takes one picture of the room, shows it flat, frees the scene (every
// geometry, material and texture, and the WebGL context), and builds the room again with no scene: the
// people, sessions, tasks and board keep working, and no frame is drawn. Live again builds the scene from
// that state, as on page load. This browser keeps the choice, so a page loaded frozen never builds the scene.
// The page flag ?scene=off starts the page frozen for a test of a panel, a button or a list (the browser
// keeps nothing of it). On that page each call that needs the scene (SCENE_CALLS) and Live throw "needs the 3D
// scene", so a world test that moves there by mistake fails with a clear message.
// It also owns window.run, which stays the same object while the room under it is rebuilt.
// What a rebuilt room needs lives in shared, which survives each room.
(function () {
  'use strict';
  const $ = window.byId;
  const KEY = 'office.view3d';
  const keep = {
    get: () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } },
    set: (v) => { try { if (v === 'frozen') localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch (e) { return false; } return true; }
  };
  if (!window.THREE || !window.OFFICE_ROSTER || !window.createOfficeRoom) { $('fallback').hidden = false; return; }

  const REAL = ['Vector2', 'Vector3', 'Vector4', 'Color', 'Quaternion', 'Euler', 'Matrix3', 'Matrix4', 'Spherical', 'MathUtils', 'Box3'];
  function inertThree(real) {
    const make = () => {
      const kept = {};
      return new Proxy(function () {}, {
        get: (t, k) => (k in kept ? kept[k] : typeof k === 'symbol' ? (k === Symbol.toPrimitive ? () => 0 : undefined) : (kept[k] = make())),
        set: (t, k, v) => { kept[k] = v; return true; },
        has: (t, k) => k in kept,
        apply: () => make(),
        construct: () => make()
      });
    };
    const ctor = make();
    return new Proxy({}, { get: (t, k) => ((typeof k === 'string' && REAL.includes(k)) || typeof real[k] === 'number' ? real[k] : ctor) });
  }

  const shared = {
    events: [], seq: 0, listeners: new Map(), sessions: new Map(), relaySeats: new Map(), done: [], leadLog: [], taskList: [], bossNotes: [],
    worldT: 0, speed: 1, part: null, decorPreview: null, people: null, built: false, started: false
  };
  const stage = $('stage'), still = $('world-still'), note = $('world-frozen');
  let canvas = $('world'), room = null, last = null;
  const inert = inertThree(window.THREE);
  const facade = {};

  function build(live) {
    room = window.createOfficeRoom({ shared, live, canvas, inert });
    for (const k of Object.keys(room.run)) {
      if (typeof room.run[k] === 'function') facade[k] = (...args) => room.run[k](...args); else facade[k] = room.run[k];
    }
    stage.dataset.view = live ? 'live' : 'frozen';
  }
  const mode = () => (room.live ? 'live' : 'frozen');
  const tell = () => window.dispatchEvent(new CustomEvent('office:view3d', { detail: mode() }));

  function freeze() {
    const picture = room.capture();
    try { last = room.dispose(); } finally { room = null; settleFrozen(picture); }
  }
  function settleFrozen(picture) {
    const fresh = canvas.cloneNode(false);
    if (fresh instanceof HTMLCanvasElement) { canvas.replaceWith(fresh); canvas = fresh; }
    canvas.hidden = true;
    $('fallback').hidden = true;
    showFrozen(picture);
    build(false);
    tell();
  }
  function showFrozen(picture) {
    if (picture) still.src = picture; else still.removeAttribute('src');
    still.hidden = !picture;
    note.toggleAttribute('data-bare', !picture);
    note.hidden = false;
  }
  function unfreeze() {
    try { room.dispose(); } finally {
      room = null;
      still.hidden = true; still.removeAttribute('src'); note.hidden = true; canvas.hidden = false;
      build(true);
      tell();
    }
  }
  function set(want) {
    if (sceneOff) {
      if (want === 'frozen') return mode();
      throw new Error('officeView3d.set(' + JSON.stringify(want) + ') needs the 3D scene, and this page was opened with ?scene=off');
    }
    const frozen = want === 'frozen';
    keep.set(frozen ? 'frozen' : 'live');
    if (frozen === !room.live) return mode();
    if (frozen) freeze(); else unfreeze();
    return mode();
  }

  const SCENE_CALLS = ['view', 'level', 'offices', 'where', 'debug'];
  const sceneOff = new URLSearchParams(location.search).get('scene') === 'off';
  const startFrozen = sceneOff || keep.get() === 'frozen';
  build(!startFrozen);
  if (startFrozen) { canvas.hidden = true; showFrozen(null); }
  if (sceneOff) {
    const needs = (what) => { throw new Error(what + ' needs the 3D scene, and this page was opened with ?scene=off'); };
    for (const k of SCENE_CALLS) facade[k] = () => needs('run.' + k);
    note.hidden = true;
  }
  window.run = facade;
  window.officeView3d = {
    mode, set,
    info: () => ({ mode: mode(), room: room.live && room.drawn(), meshes: room.live ? room.meshes() : 0, last })
  };

  const select = $('set-view3d'), pad = $('set-navpad'), rowOf = (el) => el && el.closest('.set-row');
  function mark(el, on) {
    const row = rowOf(el);
    if (!row) return;
    row.dataset.changed = on ? 'true' : 'false';
    let m = row.querySelector('.set-mark');
    if (!m) { m = document.createElement('span'); m.className = 'set-mark'; m.textContent = 'changed'; m.title = 'Not the default'; row.firstElementChild.append(m); }
    m.hidden = !on;
  }
  function draw() {
    if (select) { select.value = mode(); mark(select, mode() === 'frozen'); }
    if (pad && window.NavPad) { pad.checked = window.NavPad.shown(); mark(pad, !pad.checked); }
  }
  if (select) select.addEventListener('change', () => { set(select.value); draw(); });
  if (pad && window.NavPad) pad.addEventListener('change', () => { window.NavPad.setShown(pad.checked); draw(); });
  window.addEventListener('navpad:shown', draw);
  draw();
})();
