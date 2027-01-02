// The room id that Settings shows for the building page (relay/building-room.ts, relay/config.ts), at plan level and wired into a relay.
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { mismatchOf } from '../building-room.ts';

const ID = 'a'.repeat(32), OTHER = 'b'.repeat(32);

test('an address that names another room id warns, and one that names this room or none does not', () => {
  assert.strictEqual(mismatchOf('https://page.example.com/rooms/' + ID + '/state', ID), '');
  assert.match(mismatchOf('https://page.example.com/rooms/' + OTHER + '/state', ID), /another room id/);
  assert.strictEqual(mismatchOf('', ID), '');
  assert.strictEqual(mismatchOf('not an address', ID), '');
  assert.strictEqual(mismatchOf('https://page.example.com/other/path', ID), '');
});

test('Settings holds the room id with the setting off and no send made, the same on a second read, and equal to the next send', async (t) => {
  const R = await H.relay({ RELAY_BUILDING_BEACON_MS: '100' });
  t.after(R.stop);
  const row = async () => (await R.call('GET', '/settings')).body.settings.find((x) => x.name === 'buildingRoom');
  const first = await row();
  assert.match(first.value, /^[0-9a-f]{32}$/);
  assert.strictEqual(first.warning, '');
  assert.strictEqual((await row()).value, first.value);
  const write = await R.call('POST', '/settings', { values: { buildingRoom: OTHER } });
  assert.deepStrictEqual([write.status, write.body.message], [400, 'Room id is read only.']);
  assert.strictEqual((await row()).value, first.value);

  await R.call('POST', '/settings', { values: { buildingUrl: 'https://page.example.com/rooms/' + OTHER + '/state' } });
  assert.match((await row()).warning, /another room id/);
  await R.call('POST', '/settings', { values: { buildingUrl: 'https://page.example.com/rooms/' + first.value + '/state' } });
  assert.strictEqual((await row()).warning, '');
  await R.call('POST', '/settings', { values: { buildingToken: 'publish-token-0123456789abcdef' } });
  assert.ok(!JSON.stringify((await R.call('GET', '/settings')).body).includes('publish-token-0123456789abcdef'));
});
