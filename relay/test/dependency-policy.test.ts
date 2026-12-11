// The dependency policy (docs/constitution.md article 9): each runtime dependency is named in the
// constitution, at an exact version that bun.lock holds. These tests run the check on small
// examples, so a package that is not on the list fails here before it fails in review.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { listed, problems, parseLock, lockedVersion } = require('./dependency-policy.js');

const ARTICLE = [
  '### 8. Something else', '', '- `ignored` not in article 9', '',
  '### 9. Dependencies', '', 'Words.', '',
  '- `left-pad`: pads a string, so we do not.',
  '- `@scope/name`: a scoped one.', '',
  '### 10. Next', '', '- `also-ignored` not in article 9',
].join('\n');
const lock = (deps) => ({ packages: Object.fromEntries(Object.entries(deps).map(([k, v]) => [k, [k + '@' + v, '', {}, 'sha512-x']])) });

test('listed reads the package names in article 9 and no other article', () => {
  assert.deepStrictEqual(listed(ARTICLE), ['left-pad', '@scope/name']);
});

test('no runtime dependency passes when the lockfile is there', () => {
  assert.deepStrictEqual(problems({}, [], lock({})), []);
});

test('a runtime dependency on the list, at an exact locked version, passes', () => {
  assert.deepStrictEqual(problems({ 'left-pad': '1.3.0' }, ['left-pad'], lock({ 'left-pad': '1.3.0' })), []);
});

test('a runtime dependency that is not on the list fails', () => {
  const found = problems({ 'left-pad': '1.3.0', sneaky: '1.0.0' }, ['left-pad'], lock({ 'left-pad': '1.3.0', sneaky: '1.0.0' }));
  assert.strictEqual(found.length, 1);
  assert.match(found[0], /sneaky/);
  assert.match(found[0], /constitution/);
});

test('a range instead of an exact version fails', () => {
  const found = problems({ 'left-pad': '^1.3.0' }, ['left-pad'], lock({ 'left-pad': '1.3.0' }));
  assert.match(found.join('\n'), /exact/);
});

test('a version the lockfile does not hold fails', () => {
  const found = problems({ 'left-pad': '1.3.0' }, ['left-pad'], lock({ 'left-pad': '1.2.0' }));
  assert.match(found.join('\n'), /bun\.lock/);
});

test('a missing lockfile fails', () => {
  assert.match(problems({}, [], null).join('\n'), /bun\.lock/);
});

test('parseLock reads bun.lock, commas after the last item and all, and lockedVersion finds a scoped name', () => {
  const text = '{\n  "lockfileVersion": 2,\n  "packages": {\n    "@scope/name": ["@scope/name@2.0.1", "", {}, "sha512-x"],\n  },\n}\n';
  const parsed = parseLock(text);
  assert.strictEqual(lockedVersion(parsed, '@scope/name'), '2.0.1');
  assert.strictEqual(lockedVersion(parsed, 'left-pad'), undefined);
});
