// The christmas edition (office/figures.js, office/roster.js, office/holidays.js). Nothing here runs a browser:
// the figures are built with three.js and the page's own helpers' shape, and the holiday choice is a plain function.
// Each desk is an elf in its person's color, the manager is Santa, the Christmas decorations show whatever the
// date, and the people and robot editions are as they were.
import { pageScript } from '../page-script.ts';
import test from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const THREE = createRequire(import.meta.url)('three');
const FIGURES = pageScript('figures.js'), ROSTER = pageScript('roster.js'), HOLIDAYS = pageScript('holidays.js'), { RIG } = pageScript('poses.js');

const C = (hex) => new THREE.Color(hex).convertSRGBToLinear();
const std = (hex, o?) => new THREE.MeshStandardMaterial(Object.assign({ color: C(hex), roughness: 0.7, metalness: 0 }, o || {}));
const at = (m, p) => { m.position.set(p[0], p[1], p[2]); return m; };
const mesh = (geo, mat, parent) => { const m = new THREE.Mesh(geo, mat); if (parent) parent.add(m); return m; };
const SPHERE = new THREE.SphereGeometry(1, 8, 6), BOX = new THREE.BoxGeometry(1, 1, 1), CYL = new THREE.CylinderGeometry(1, 1, 1, 8);
const KIT = {
  THREE, RIG, C, std, mesh, metal: (hex, r) => std(hex, { metalness: 0.75, roughness: r }), makeCanvas: () => ({ getContext: () => ({}) }), tex: () => null,
  ball: (parent, mat, p, r, s) => { const m = at(mesh(SPHERE, mat, parent), p); m.scale.set(r * (s ? s[0] : 1), r * (s ? s[1] : 1), r * (s ? s[2] : 1)); return m; },
  block: (parent, mat, p, size) => { const m = at(mesh(BOX, mat, parent), p); m.scale.set(size[0], size[1], size[2]); return m; },
  cyl: (parent, mat, p, r, h, rTop) => { const m = at(mesh(rTop != null ? new THREE.CylinderGeometry(rTop, r, h, 8) : CYL, mat, parent), p); if (rTop == null) m.scale.set(r, h, r); return m; },
  rod: (parent, mat, a, b, r) => { const m = mesh(CYL, mat, parent); m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2); m.scale.set(r, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), r); return m; }
};
const DESKS = [ROSTER.lead].concat(ROSTER.workers);
const colorsOf = (root) => { const seen = new Set<number>(); root.traverse((o) => { if (o.isMesh) seen.add(o.material.color.getHex()); }); return seen; };
const made = (edition, def) => FIGURES.deskFigure(ROSTER, edition, def);

test('edition christmas draws each desk as an elf in its person\'s color, and the other editions do not', () => {
  assert.strictEqual(FIGURES.edition('?edition=christmas', ROSTER), 'christmas');
  const tunics = new Set<number>();
  for (const def of DESKS) {
    const m = made('christmas', def);
    assert.strictEqual(m.figure, 'elf', def.id);
    assert.strictEqual(m.color, def.color, def.id);
    const f = FIGURES.elf(KIT, m);
    assert.strictEqual(f.kind, 'elf');
    assert.ok(f.tunic.color.equals(C(def.color)), def.id + ' wears its person\'s color');
    assert.ok(colorsOf(f.hat).has(C(def.color).getHex()), def.id + ' has a hat in that color');
    tunics.add(f.tunic.color.getHex());
    for (const key of ['pelvis', 'spine', 'neck', 'head']) assert.ok(f[key], key);
    for (const side of ['L', 'R']) for (const key of ['sh', 'el']) assert.ok(f.arms[side][key], side + key);
    for (const side of ['L', 'R']) assert.ok(f.legs[side].hip && f.legs[side].knee && f.hands[side], side);
  }
  assert.strictEqual(tunics.size, DESKS.length, 'people stay told apart');
  for (const def of DESKS) {
    assert.strictEqual(made('people', def), null, 'people: ' + def.id + ' is the person in the roster');
    assert.strictEqual(made('robots', def).figure, 'robot', 'robots: ' + def.id);
  }
});

test('an elf has a pointed hat with a bell or a pompom, pointed ears, striped stockings and curled shoes', () => {
  const [bell, pompom] = [true, false].map((b) => FIGURES.elf(KIT, { color: '#8fd19e', bell: b }));
  const cones = (root) => { let n = 0; root.traverse((o) => { if (o.isMesh && o.geometry.type === 'ConeGeometry') n++; }); return n; };
  assert.strictEqual(cones(bell.head), 2, 'one pointed ear on each side');
  const hatColors = (f) => [...colorsOf(f.hat)].length;
  assert.strictEqual(hatColors(bell), hatColors(pompom) + 1, 'a gold bell, or a white pompom on the trim\'s white');
  for (const side of ['L', 'R']) {
    const stripes = new Set<number>(), { hip } = bell.legs[side];
    hip.traverse((o) => { if (o.isMesh) stripes.add(o.material.color.getHex()); });
    assert.ok(stripes.size >= 2, side + ' stocking is striped');
  }
  assert.ok(bell.hat.parent === bell.head && bell.hatTop > 0, 'the hat sits on the head, and a party hat has a place above it');
  assert.ok(bell.tagLift > 0, 'the name tag sits above the hat');
});

test('the manager is Santa in the christmas edition, and a suit in the others', () => {
  const santa = FIGURES.managerLook(ROSTER, 'christmas');
  assert.deepStrictEqual([santa.top, santa.extra, !!santa.santaHat, santa.shirt, santa.shoes], ['santa', 'santabeard', true, '#c8102e', '#17120f']);
  assert.ok(santa.height > ROSTER.manager.look.height, 'a bit taller');
  assert.strictEqual(FIGURES.managerLook(ROSTER, 'people').top, 'suit');
  assert.strictEqual(FIGURES.managerLook(ROSTER, 'robots').top, 'suit');
  assert.strictEqual(FIGURES.managerLook(ROSTER, 'robots').hat, '#4a443d', 'robots keep the fedora');
  assert.strictEqual(FIGURES.managerLook(ROSTER, 'people'), ROSTER.manager.look);
});

test('the Christmas decorations show in the christmas edition on any date, until the switch is off', () => {
  const always = FIGURES.decorations(ROSTER, 'christmas');
  assert.strictEqual(always, 'christmas');
  for (const day of [{ y: 2026, m: 7, d: 1 }, { y: 2026, m: 9, d: 1 }, { y: 2027, m: 2, d: 14 }, { y: 2026, m: 12, d: 20 }]) {
    const h = HOLIDAYS.shown(day, true, '', always);
    assert.deepStrictEqual([h.key, h.year, h.preview], ['christmas', day.y, false], JSON.stringify(day));
    assert.strictEqual(HOLIDAYS.shown(day, false, '', always), null, 'off is off: ' + JSON.stringify(day));
  }
  assert.strictEqual(HOLIDAYS.shown({ y: 2026, m: 10, d: 25 }, true, '', always).key, 'christmas', 'not Halloween, which the date would show');
  assert.strictEqual(HOLIDAYS.shown({ y: 2026, m: 7, d: 1 }, true, 'easter', always).key, 'easter', 'a preview still wins');
});

test('the people and robots editions keep the date\'s decorations', () => {
  for (const edition of ['people', 'robots']) {
    const always = FIGURES.decorations(ROSTER, edition);
    assert.strictEqual(always, null, edition);
    assert.strictEqual(HOLIDAYS.shown({ y: 2026, m: 9, d: 1 }, true, '', always), null, edition + ' shows nothing on 1 September');
    assert.strictEqual(HOLIDAYS.shown({ y: 2026, m: 7, d: 1 }, true, '', always).key, 'july4', edition + ' shows the Fourth of July on 1 July');
    assert.strictEqual(HOLIDAYS.shown({ y: 2026, m: 12, d: 20 }, true, '', always).key, 'christmas', edition + ' shows Christmas from 14 days before it');
  }
  assert.strictEqual(FIGURES.decorations(ROSTER, 'nonsense'), null);
  assert.strictEqual(FIGURES.decorations(null, 'christmas'), null);
});
