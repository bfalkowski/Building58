// The Autopilot only list takes any id the ticket store knows, as the store's text (1044, T-12, B58-123), and lowercase
// labels. An id the store does not know gets 400 bad_value and changes nothing.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { relay } = require('./helpers.ts');
import { onlyItems } from '../autopilot-plan.ts';

test('the only list on a store with GitHub, local and Jira style ids', async (t) => {
  const R = await relay({ RELAY_TICKET_STORE: path.join(import.meta.dirname, 'jira-store.ts') });
  t.after(R.stop);
  const post = (only) => R.call('POST', '/autopilot', { on: true, only });
  for (const id of ['1044', 'T-12', 'B58-123']) {
    await t.test(id + ' is accepted as the store\'s text', async () => {
      const r = await post(id);
      assert.strictEqual(r.status, 200, JSON.stringify(r.body));
      assert.deepStrictEqual(r.body.only, [id]);
    });
  }
  await t.test('ids and a label in one list, ids given as numbers too', async () => {
    const r = await post([1044, 'T-12', 'flaky']);
    assert.deepStrictEqual(r.body.only, ['1044', 'T-12', 'flaky']);
  });
  await t.test('an id the store does not know gets bad_value and the list stays', async () => {
    await post('T-12');
    for (const bad of ['9999', 'T-999999', 'B58-999']) {
      const r = await post(['T-12', bad]);
      assert.strictEqual(r.status, 400, JSON.stringify(r.body));
      assert.strictEqual(r.body.error, 'bad_value');
      assert.deepStrictEqual((await R.call('GET', '/autopilot')).body.only, ['T-12']);
    }
  });
});

test('onlyItems keeps ids as text and tells labels from unknown ids', () => {
  const all = [{ id: '1044' }, { id: 'T-12' }, { id: 'B58-123' }];
  assert.deepStrictEqual(onlyItems(['1044', 't-12', 'b58-123', 'flaky', '1044'], all), { items: ['1044', 'T-12', 'B58-123', 'flaky'], unknown: [] });
  assert.deepStrictEqual(onlyItems(['1045', 'B58-9', 'bad label!'], all), { items: [], unknown: ['1045', 'B58-9', 'bad label!'] });
});
