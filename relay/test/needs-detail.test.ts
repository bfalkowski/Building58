// Ticket 2427 part 3: a ticket filed with a part of the form missing carries the mark needs detail and still files; a ticket
// with every part does not. The Metrics share counts both. Clearing the mark by an edit that fills the form.
import test from 'node:test';
import assert from 'node:assert';
import { EXAMPLE, needsDetail } from '../ticket-form.ts';
import * as H from './helpers.ts';

test('needsDetail is true for a one-paragraph body and false for the whole form', () => {
  assert.strictEqual(needsDetail('One paragraph about a jam.'), true);
  assert.strictEqual(needsDetail(EXAMPLE.replace(/## Out of scope\n.*$/s, '## Out of scope\n')), true, 'a heading with no text is missing');
  assert.strictEqual(needsDetail(EXAMPLE), false);
});

test('a one-paragraph ticket files and carries the mark, a whole one does not, the share follows, and a whole edit clears it', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const share = async () => (await R.call('GET', '/metrics?range=7d')).body.form;
  const file = (title, body) => R.call('POST', '/tickets', { title, repo, body, priority: 'normal', kind: 'docs' });

  assert.deepStrictEqual(await share(), { total: 0, whole: 0, needDetail: 0, share: null });
  const thin = await file('Thin ticket', 'Just one paragraph.');
  assert.strictEqual(thin.status, 201, JSON.stringify(thin.body));
  assert.strictEqual(thin.body.ticket.needsDetail, true);
  const whole = await file('Whole ticket', EXAMPLE);
  assert.strictEqual(whole.status, 201);
  assert.notStrictEqual(whole.body.ticket.needsDetail, true);
  assert.deepStrictEqual(await share(), { total: 2, whole: 1, needDetail: 1, share: 50 });

  const edited = await R.call('POST', '/tickets/' + thin.body.ticket.id + '/edit', { body: EXAMPLE });
  assert.strictEqual(edited.status, 200, JSON.stringify(edited.body));
  assert.strictEqual(edited.body.ticket.needsDetail, false);
  const still = await R.call('POST', '/tickets/' + whole.body.ticket.id + '/edit', { body: 'Short now.' });
  assert.strictEqual(still.status, 200);
  assert.notStrictEqual(still.body.ticket.needsDetail, true, 'an edit does not mark a ticket, only filing does');
});
