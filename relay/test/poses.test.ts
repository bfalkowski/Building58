// A seated person's arms never pass through their desk, from office/poses.js. Each move between
// the seated poses is played frame by frame the way office/office.js plays it (applyPose), and
// each frame the forearm and hand are checked against the desk top. Nothing here runs a browser.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { POSE, RIG, typePoseFor, aimArms, chairTurn, towards, ARM_CARRY_SIT, ARM_SIP } = require('../../office/poses.js');

// The desk top is 0.70 to 0.75 high. Its front edge is 0.27 in front of the chair's spot at the
// Lead's desk and 0.29 at the benches (desk() and bench() in office/office.js), so 0.27 holds for
// both. Measured here from the rig, not from poses.js, so a wrong check there cannot hide a hit.
const TOP = 0.75, UNDER = 0.70, EDGE = 0.27;
// office/roster.js asks for heights from 0.8 to 1.1.
const HEIGHTS = [0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1];
const FPS = [30, 60, 144];

const rx = (a, [x, y, z]: any[]) => [x, y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
const rz = (a, [x, y, z]: any[]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), z];
const add = (a, b) => a.map((v, i) => v + b[i]);
// Points along one arm, from the elbow to the hand, as [forward, up, radius, side], the way
// buildPerson nests the groups: spine leans at the pelvis, the shoulder turns x then z, the elbow turns x.
function armPoints(p, side, height) {
  const s = side === 'L' ? 1 : -1, sz = side === 'L' ? p.sLz : -p.sRz;
  const out = [];
  for (let i = 0; i <= 10; i++) {
    const u = i / 10;
    let v = rx(p['s' + side + 'x'], rz(sz, add([0, -RIG.upperArm, 0], rx(p['e' + side], [0, -RIG.forearm * u, 0]))));
    v = add(rx(p.lean, add(v, [RIG.shoulderX * s, RIG.shoulderY, 0])), [0, RIG.spine + p.py, 0]);
    out.push([v[2] * height, v[1] * height, (i === 0 || i === 10 ? 0.048 : 0.041) * height, v[0] * height]);  // the elbow and hand balls, and the forearm
  }
  return out;
}
// How deep any part of either arm is in the desk top, in metres. ahead moves the person forward,
// and swivel turns them with the chair, either way.
function depth(p, height, ahead, swivel = 0) {
  let worst = 0;
  for (const side of ['L', 'R']) for (const [z0, y, r, x] of armPoints(p, side, height)) {
    const z = Math.max(z0 * Math.cos(swivel) + x * Math.sin(swivel), z0 * Math.cos(swivel) - x * Math.sin(swivel)) + ahead, inY = Math.min(y + r - UNDER, TOP - (y - r)), inZ = z + r - EDGE;
    if (inY > 0 && inZ > 0) worst = Math.max(worst, Math.min(inY, inZ));
  }
  return worst;
}
// Plays one move like applyPose: the arms take their route while the person is in the chair,
// or still within 3 cm of it as they get up. ahead(t) is how far in front of the chair they are.
// swivel is the chair's turn at the start, easing back to 0 as applyPose eases it.
function play(from, to, height, fps, ahead: Function = () => 0, seated = true, swivel = 0) {
  const p = Object.assign({}, from), route = {}, dt = 1 / fps;
  let worst = 0;
  for (let t = 0; t < 3; t += dt) {
    const off = ahead(t), aim = seated || off < 0.03 ? aimArms(route, p, to, height, off, swivel) : to;
    towards(p, aim, Math.min(1, dt * 7));
    swivel -= swivel * Math.min(1, dt * 3);
    worst = Math.max(worst, depth(p, height, off, swivel));
  }
  const left = Math.max(...Object.keys(to).map((j) => Math.abs(p[j] - to[j])));
  return { worst, left };
}

const seatedPoses = (height) => ({
  sit: POSE.sit, type: typePoseFor(height), leanback: POSE.leanback, stretch: POSE.stretch, phone: POSE.phoneSit, wave: POSE.wave,
  mug: Object.assign({}, POSE.sit, ARM_CARRY_SIT), sip: Object.assign({}, POSE.sit, ARM_SIP)
});

test('every seated pose rests clear of the desk, for every height', () => {
  for (const h of HEIGHTS) for (const [name, pose] of Object.entries<any>(seatedPoses(h))) {
    assert.strictEqual(depth(pose, h, 0), 0, `${name} at height ${h}`);
  }
});

test('no move between seated poses passes an arm through the desk, and each one arrives', () => {
  const hits = [];
  for (const h of HEIGHTS) for (const fps of FPS) {
    const P = seatedPoses(h);
    for (const a of Object.keys(P)) for (const b of Object.keys(P)) {
      if (a === b) continue;
      const { worst, left } = play(P[a], P[b], h, fps);
      if (worst > 0.001) hits.push(`${a} to ${b}, height ${h}, ${fps} fps: ${(worst * 1000).toFixed(0)} mm deep`);
      assert.ok(left < 0.01, `${a} to ${b}, height ${h}, ${fps} fps, ends ${left.toFixed(3)} off its pose`);
    }
  }
  assert.deepStrictEqual(hits, []);
});

test('sitting down and getting up keep the hands out of the desk', () => {
  // The sit step slides the person from 0.14 in front of the chair to it in 0.6 s, and the stand
  // step slides them back out in 0.55 s (tickWorker in office/office.js).
  const hits = [];
  for (const h of HEIGHTS) for (const fps of FPS) {
    const down = play(POSE.stand, POSE.sit, h, fps, (t) => 0.14 * (1 - Math.min(1, t / 0.6)));
    const up = play(POSE.sit, POSE.stand, h, fps, (t) => 0.14 * Math.min(1, t / 0.55), false);
    if (down.worst > 0.001) hits.push(`sitting down, height ${h}, ${fps} fps: ${(down.worst * 1000).toFixed(0)} mm`);
    if (up.worst > 0.001) hits.push(`getting up, height ${h}, ${fps} fps: ${(up.worst * 1000).toFixed(0)} mm`);
  }
  assert.deepStrictEqual(hits, []);
});

test('the swivel fidget keeps the hands clear, in the chair and as the next fidget starts', () => {
  // The swivel fidget turns the chair up to 0.55 either way with the sit pose (fidgetOf and
  // FIDGET_POSE in office/office.js). The turn eases back while the next pose begins.
  const SWIVEL = 0.55, hits = [];
  for (const h of HEIGHTS) {
    if (depth(POSE.sit, h, 0, SWIVEL) > 0) hits.push(`sit, turned, height ${h}: ${(depth(POSE.sit, h, 0, SWIVEL) * 1000).toFixed(1)} mm`);
    const P = seatedPoses(h);
    for (const fps of FPS) for (const b of Object.keys(P)) {
      const { worst } = play(POSE.sit, P[b], h, fps, () => 0, true, SWIVEL);
      if (worst > 0.001) hits.push(`sit to ${b}, turned, height ${h}, ${fps} fps: ${(worst * 1000).toFixed(0)} mm deep`);
    }
  }
  assert.deepStrictEqual(hits, []);
});

test('the swivel fidget keeps the hands clear when it starts from another seated pose', () => {
  // In the room the fidget before it, such as phone or wave, leaves the arms up, and the turn
  // starts at 0 and passes through 0 about every 3.5 s (fidgetOf in office/office.js). The chair
  // turns only once the arms are at their pose. After 5 s the next fidget, wave, starts. Three
  // phases, 2 s apart, put the start of the turn near its zero, its peak and its other side.
  const hits = [];
  for (const h of HEIGHTS) for (const fps of FPS) {
    const P = seatedPoses(h);
    for (const a of Object.keys(P)) for (const phase of [0, 2, 4]) {
      const p = Object.assign({}, P[a]), route = {}, dt = 1 / fps;
      let swivel = 0, worst = 0;
      for (let t = 0; t < 7; t += dt) {
        const to = t < 5 ? POSE.sit : P.wave, want = t < 5 ? Math.sin(t * 0.9 + phase) * 0.55 : 0;
        swivel += (chairTurn(p, to, want) - swivel) * Math.min(1, dt * 3);
        towards(p, aimArms(route, p, to, h, 0, swivel), Math.min(1, dt * 7));
        worst = Math.max(worst, depth(p, h, 0, swivel));
      }
      if (worst > 0.001) hits.push(`${a} to swivel, phase ${phase}, height ${h}, ${fps} fps: ${(worst * 1000).toFixed(0)} mm deep`);
    }
  }
  assert.deepStrictEqual(hits, []);
});
