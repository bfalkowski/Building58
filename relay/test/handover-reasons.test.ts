// 2116: a hand-over reason with no check that says if it still holds does not pass review. Every reason word that
// relay/autopilot.ts or relay/autopilot-plan.ts gives to a hand-over is listed as checked, as one only the person can answer, or as
// still unchecked (the ticket that finishes them is named in the header of relay/autopilot-plan.ts). A new reason word fails here until it is listed.
import fs from 'fs';
import test from 'node:test';
import assert from 'node:assert';
import { BACK_REASONS, ALSO_CHECKED, PERSON_REASONS, UNCHECKED_REASONS } from '../autopilot-plan.ts';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const found = () => {
  const src = read('autopilot.ts'), plan = read('autopilot-plan.ts');
  const out = new Set<string>();
  for (const m of src.matchAll(/handOver\((?:[^;]*?)'([a-z]+(?:-[a-z]+)+|stalled)'(?:, [^;]*)?\)/g)) out.add(m[1]);
  for (const m of plan.matchAll(/reason: '([a-z]+(?:-[a-z]+)*)'/g)) out.add(m[1]);
  return [...out];
};

test('every hand-over reason is checked, person-only, or listed as unchecked', () => {
  const known = [...BACK_REASONS, ...ALSO_CHECKED, ...PERSON_REASONS, ...UNCHECKED_REASONS];
  const missing = found().filter((r) => !known.includes(r));
  assert.deepStrictEqual(missing, [], 'a hand-over reason has no check: add one, or list it');
  assert.ok(found().includes('ci-red') && found().includes('stalled') && found().includes('protected-file'), 'the scan finds reasons');
});

test('no reason is listed twice, and a checked reason is not also listed as unchecked', () => {
  const all = [...BACK_REASONS, ...ALSO_CHECKED, ...PERSON_REASONS, ...UNCHECKED_REASONS];
  assert.strictEqual(new Set(all).size, all.length);
});
