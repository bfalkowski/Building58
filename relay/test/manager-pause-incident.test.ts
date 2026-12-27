// Each pause by the manager is an incident in incidents.json (relay/incidents.ts): its reason and evidence at the pause, who
// resumed, how long and what changed at the resume, and the person's answer to Was this pause needed? on Needs you.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import * as H from './helpers.ts';

const GET = 'GET', POST = 'POST';
test('a pause by the manager is an incident that the resume fills and the person answers', async (t) => {
  const R = await H.relay({});
  t.after(R.stop);
  const repo = H.makeRepo(R.home);
  const tokenOf = async (s) => ({ 'X-Office-Token': await H.until(() => { try { return H.sessionToken(s.sessionId); } catch (e) { return null; } }, 'the token') });
  const mgr = await tokenOf((await R.call(POST, '/terminals', { cwd: repo, role: 'manager', title: 'Manager' })).body);
  await R.call(POST, '/settings', { values: { managerPausesRoom: true } });
  const incidents = () => { const f = path.join(R.home, '.office-world', 'incidents.json'); return fs.existsSync(f) ? Object.values(JSON.parse(fs.readFileSync(f, 'utf8'))).flat().filter((i: any) => i.kind === 'manager-pause') as any[] : []; };
  const asks = async () => (await R.call(GET, '/needs-you')).body.items.filter((i) => i.kind === 'pause-review');

  assert.strictEqual((await R.call(POST, '/pause', { why: 'Main red for 70 minutes.', evidence: 'run 123' }, mgr)).status, 200);
  await H.until(() => incidents().length === 1, 'the incident');
  const open = incidents()[0];
  assert.deepStrictEqual([open.reason, open.evidence, open.resumedBy, open.minutes, open.needed], ['Main red for 70 minutes.', 'run 123', null, null, null]);
  assert.deepStrictEqual(await asks(), [], 'no question while the room is paused');

  assert.strictEqual((await R.call(POST, '/resume')).status, 200);
  await H.until(() => incidents()[0].resumedAt, 'the resume');
  const done = incidents()[0];
  assert.deepStrictEqual([done.resumedBy, done.minutes, done.filed, done.merged, done.reverted], ['the person', 1, 0, 0, 0]);
  const [ask] = await asks();
  assert.match(ask.line, /Main red for 70 minutes.*run 123.*the person resumed it after 1 minute.*Was this pause needed\?/);
  assert.strictEqual(ask.link.pause, done.key);

  const verdict = (body, headers?) => R.call(POST, '/needs-you/pause-verdict', body, headers);
  assert.strictEqual((await verdict({ key: done.key, needed: 'maybe' })).status, 400, 'not one of yes, partly, no');
  assert.strictEqual((await verdict({ key: 'nope', needed: 'yes' })).status, 404);
  assert.strictEqual((await verdict({ key: done.key, needed: 'yes' }, mgr)).status, 403, 'the manager does not answer for the person');
  assert.strictEqual((await asks()).length, 1, 'refused answers change nothing');
  assert.strictEqual((await verdict({ key: done.key, needed: 'partly', why: 'Main was red but one PR was the cause.' })).status, 200);
  assert.deepStrictEqual([incidents()[0].needed, incidents()[0].why], ['partly', 'Main was red but one PR was the cause.']);
  assert.deepStrictEqual(await asks(), []);
  assert.strictEqual((await verdict({ key: done.key, needed: 'no' })).status, 200, 'the person may change the answer');
  assert.strictEqual(incidents()[0].needed, 'no');
});
