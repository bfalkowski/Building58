// The image the code needs (relay/image-need.ts): docker/image-needs.json names the smallest image version, the image says its own in
// IMAGE_VERSION, and an older image gives one Needs you item, "Pull a new image", with the reason.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { needsOf } from '../image-need.ts';
import { listOf, severityOf } from '../needs-you-plan.ts';

const NEEDS = JSON.stringify({ version: 3, reason: 'the backup runs pg_dump' });
const io = (env: Record<string, string>, text: string | null = NEEDS) => ({ env: { RELAY_IN_CONTAINER: '1', ...env }, read: () => text });

test('an image older than the file says gives one item with the reason, an image at or above it gives none', () => {
  const old = needsOf(io({ IMAGE_VERSION: '2' }));
  assert.strictEqual(old.length, 1);
  assert.match(old[0].line, /^Pull a new image/);
  assert.match(old[0].line, /the backup runs pg_dump/);
  assert.match(old[0].line, /version 2.*needs 3/);
  const listed = listOf({ seats: [], tasks: [], image: old });
  assert.strictEqual(listed[0].kind, 'image-old');
  assert.strictEqual(severityOf('image-old'), 'normal');
  assert.deepStrictEqual(needsOf(io({ IMAGE_VERSION: '3' })), []);
  assert.deepStrictEqual(needsOf(io({ IMAGE_VERSION: '4' })), []);
});

test('an image that names no version counts as version 0, a room outside a container is not asked, and a file that cannot be read says nothing', () => {
  assert.strictEqual(needsOf(io({})).length, 1);
  assert.deepStrictEqual(needsOf({ env: { IMAGE_VERSION: '0' }, read: () => NEEDS }), []);
  assert.deepStrictEqual(needsOf(io({}, null)), []);
  assert.deepStrictEqual(needsOf(io({}, '{not json')), []);
});

test('the Dockerfile sets an image version that is at least the file\'s, and the smoke test runs pg_dump --version in the image', () => {
  const root = path.join(import.meta.dirname, '..', '..');
  const needs = JSON.parse(fs.readFileSync(path.join(root, 'docker', 'image-needs.json'), 'utf8'));
  const docker = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const set = docker.match(/^ENV IMAGE_VERSION=(\d+)$/m);
  assert.ok(set, 'the Dockerfile sets ENV IMAGE_VERSION');
  assert.ok(Number(set[1]) >= needs.version);
  assert.match(fs.readFileSync(path.join(root, 'docker', 'smoke.sh'), 'utf8'), /--entrypoint pg_dump "\$IMAGE" --version/);
});
