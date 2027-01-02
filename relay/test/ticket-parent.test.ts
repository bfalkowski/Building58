// Plan 1 of docs/design/jira-project.md (ticket 2509): a ticket's parent and noParentWhy. Only the person and the standing PM set
// them, only in Triage or Ready; the parent names a container or a Jira key and not the ticket; while Jira is the store or the
// mirror a create with neither is refused, and with GitHub (or the local store) as the only store it is not.
import { createRequire } from 'node:module';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';
import { fieldsFrom, missing, mayAsk, jiraOn } from '../ticket-parent.ts';
const require = createRequire(import.meta.url);
const { start } = require('./fake-jira.ts');

test('plan: the parent is a container or a Jira key, never the ticket, and the rule needs Jira and a non-container', () => {
  const all = [{ id: 'E1', container: true }, { id: 'W1' }];
  assert.deepStrictEqual(fieldsFrom({ parent: 'E1' }, all, 'W2'), { parent: 'E1' });
  assert.deepStrictEqual(fieldsFrom({ parent: 'B58-12', noParentWhy: ' none\nhere ' }, all, 'W2'), { parent: 'B58-12', noParentWhy: 'none here' });
  assert.deepStrictEqual(fieldsFrom({ parent: null, noParentWhy: '' }, all, 'W2'), { parent: null, noParentWhy: null });
  for (const parent of ['W1', 'E1x', 'b58-12', 'B58-0', 'B58-', '']) {
    const r: any = fieldsFrom({ parent }, all, 'W2');
    if (parent === '') assert.strictEqual(r.parent, null);
    else assert.strictEqual(r.error[1].error, 'bad_parent', parent);
  }
  assert.strictEqual((fieldsFrom({ parent: 'E1' }, all, 'E1') as any).error[1].error, 'bad_parent', 'not itself');
  assert.strictEqual((fieldsFrom({ noParentWhy: 'x'.repeat(201) }, all, 'W2') as any).error[1].error, 'bad_no_parent_why');
  assert.strictEqual((fieldsFrom({ noParentWhy: 5 }, all, 'W2') as any).error[1].error, 'bad_no_parent_why');
  assert.strictEqual(missing(true, false, null, null), true);
  assert.strictEqual(missing(true, false, 'E1', null), false);
  assert.strictEqual(missing(true, false, null, 'why'), false);
  assert.strictEqual(missing(true, true, null, null), false, 'a container is exempt');
  assert.strictEqual(missing(false, false, null, null), false, 'no Jira, no rule');
  assert.strictEqual(jiraOn({ RELAY_TICKET_MIRROR: 'jira' }), true);
  assert.strictEqual(jiraOn({ RELAY_TICKET_STORE: 'jira' }), true);
  assert.strictEqual(jiraOn({ RELAY_TICKET_STORE: 'github' }), false);
  assert.strictEqual(jiraOn({}), false);
  assert.strictEqual(mayAsk(null, false), null);
  assert.strictEqual(mayAsk({ role: 'pm' }, true), null);
  assert.ok(mayAsk({ role: 'pm' }, false));
  assert.ok(mayAsk({ role: 'dev' }, true));
});

test('routes: a Dev gets 403 and the standing PM 200, in Triage or Ready only', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const start = async (extra?) => (await R.call('POST', '/terminals', { cwd: repo, ...extra })).body;
  const tokenOf = (s) => H.until(() => { try { return { 'X-Office-Token': H.sessionToken(s.sessionId) }; } catch (e) { return null; } }, 'the token');
  const pmT = await tokenOf(await start({ role: 'pm', title: 'PM: an idea' }));
  const devT = await tokenOf(await start());
  const file = async (title) => (await R.call('POST', '/tickets', { title, repo, priority: 'normal' })).body.ticket.id;
  const edit = (id, changes, who?) => R.call('POST', '/tickets/' + id + '/edit', changes, who);
  const ticket = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  const epic = await file('Epic');
  assert.strictEqual((await edit(epic, { container: true })).status, 200);
  const a = await file('Work A'), b = await file('Work B');

  assert.strictEqual((await edit(a, { parent: epic }, devT)).status, 403);
  assert.strictEqual((await edit(a, { noParentWhy: 'x' }, devT)).status, 403);
  assert.ok(!(await ticket(a)).parent);
  const ok = await edit(a, { parent: epic }, pmT);
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.deepStrictEqual(ok.body.edited, ['parent']);
  assert.strictEqual((await ticket(a)).parent, epic);
  assert.strictEqual((await edit(b, { noParentWhy: 'A one-off fix.' }, pmT)).status, 200);
  assert.strictEqual((await ticket(b)).noParentWhy, 'A one-off fix.');
  assert.strictEqual((await edit(b, { parent: b }, pmT)).status, 400, 'not itself');
  assert.strictEqual((await edit(b, { parent: a }, pmT)).status, 400, 'not a container');
  assert.strictEqual((await edit(b, { parent: null })).status, 200);
  assert.strictEqual((await ticket(b)).parent || null, null);
  assert.strictEqual((await edit(a, { parent: null }, pmT)).status, 200);

  const started = await file('Started');
  assert.strictEqual((await R.call('POST', '/tickets/' + started + '/start', {})).status, 200);
  assert.strictEqual((await edit(started, { parent: epic })).status, 409);
  assert.strictEqual((await edit(started, { parent: epic }, pmT)).status, 403);

  const made = await R.call('POST', '/tickets', { title: 'Filed with a parent', repo, parent: epic });
  assert.strictEqual(made.status, 201, JSON.stringify(made.body));
  assert.strictEqual(made.body.ticket.parent, epic);
  assert.strictEqual((await R.call('POST', '/tickets', { title: 'Dev gives parent', repo, priority: 'normal', kind: 'docs', parent: epic }, devT)).status, 403);
  const bad = await R.call('POST', '/tickets', { title: 'Bad parent', repo, parent: 'nope' });
  assert.deepStrictEqual([bad.status, bad.body.error], [400, 'bad_parent']);
  const plain = await R.call('POST', '/tickets', { title: 'No parent, no Jira', repo });
  assert.strictEqual(plain.status, 201, 'with no Jira the rule does not apply');
});

test('routes: while Jira is the mirror a create with neither is refused, and filed with either', async (t) => {
  const f = await start({ clock: Date.parse('2099-01-01T00:00:00Z') });
  t.after(() => f.close());
  const R = await H.relay({ RELAY_TICKET_MIRROR: 'jira', RELAY_TICKET_COMPARE: 'off', RELAY_JIRA_URL: f.url, RELAY_JIRA_PROJECT: 'B58', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, RELAY_TICKET_KEY: 'k' });
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const pm = (await R.call('POST', '/terminals', { cwd: repo, role: 'pm', title: 'PM: an idea' })).body;
  const pmT = await H.until(() => { try { return { 'X-Office-Token': H.sessionToken(pm.sessionId) }; } catch (e) { return null; } }, 'the token');
  const form = 'What to build: x\nAcceptance criteria: y\nBlocked by: none\nOut of scope: z';
  const make = (fields, who?) => R.call('POST', '/tickets', { repo, body: form, kind: 'docs', ...fields }, who);
  for (const who of [undefined, pmT]) {
    const none = await make({ title: 'Neither ' + (who ? 'pm' : 'you') }, who);
    assert.deepStrictEqual([none.status, none.body.error], [400, 'no_parent']);
  }
  assert.strictEqual((await make({ title: 'With a key', parent: 'B58-3' })).status, 201);
  const why = await make({ title: 'With a reason', noParentWhy: 'A one-off.' });
  assert.strictEqual(why.status, 201, JSON.stringify(why.body));
  const id = why.body.ticket.id;
  const epic = (await make({ title: 'An epic', parent: 'B58-4' })).body.ticket.id;
  assert.strictEqual((await R.call('POST', '/tickets/' + epic + '/edit', { container: true })).status, 200);
  const clear = await R.call('POST', '/tickets/' + id + '/edit', { noParentWhy: null });
  assert.deepStrictEqual([clear.status, clear.body.error], [400, 'no_parent']);
  assert.strictEqual((await R.call('POST', '/tickets/' + epic + '/edit', { parent: null })).status, 200, 'a container is exempt');
});
