// The baked look (office/look.js) bakes every solid part that does not move, and hides the live copy.
// A part that moves but is missing from the movers list in office/office.js stays shut or still in the
// baked look. This test finds each group the room code turns or moves after it is built, and checks
// that the movers list names it. A part is a Group or a Mesh. A move is a write to an axis (=, +=, -=,
// *=, /=) or a set( or copy( call on its rotation, position or scale, or a call on its quaternion.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'office', 'office.js'), 'utf8');
const lines = source.split('\n');

function movedParts(code) {
  const names = [...code.matchAll(/^ {2}const (\w+) = new THREE\.(?:Group|Mesh)\(/gm)].map((m) => m[1]);
  return names.filter((name) => {
    const moves = new RegExp('\\b' + name + '\\.(?:(?:rotation|position|scale)\\.(?:[xyz] *[-+*/]?= |set\\(|copy\\()|quaternion\\.\\w+\\()');
    return code.split('\n').some((l) => moves.test(l) && !l.includes('const ' + name + ' = '));
  });
}

test('the scan sees each kind of move on a group or a mesh, and ignores the build line', () => {
  const part = (kind, move) => '  const p = new THREE.' + kind + '(); p.position.set(1, 2, 3);\n' + (move ? '  ' + move + '\n' : '');
  assert.deepStrictEqual(movedParts(part('Group', '')), []);
  for (const kind of ['Group', 'Mesh']) {
    for (const move of ['p.position.set(0, 1, 0);', 'p.rotation.set(0, 1, 0);', 'p.position.copy(v);', 'p.scale.x *= 2;', 'p.quaternion.copy(q);', 'p.quaternion.setFromAxisAngle(a, 1);']) {
      assert.deepStrictEqual(movedParts(part(kind, move)), ['p'], kind + ': ' + move);
    }
  }
});

test('every group the room turns or moves is on the movers list the baked look gets', () => {
  const list = lines.find((l) => /^\s*movers: \(\) =>/.test(l));
  assert.ok(list, 'the movers list is in office.js');
  const moved = movedParts(source);
  assert.ok(moved.includes('door') && moved.includes('fridgeDoor'), 'the scan finds the doors: ' + moved);
  for (const name of moved) assert.match(list, new RegExp('[\\s,\\[]' + name + '[\\s,\\]]'), name + ' moves, so it must be on the movers list');
});
