// T-249: With the GitHub ticket store, an approval holds for the text the person approved. The signed note keeps
// a hash of the title and the body. An edit made on GitHub, with the note kept, takes the approval away.
// Each test stops its relay before it removes the folder the fake GitHub keeps its issues in, so a relay never
// reads a folder that is gone while a failed assertion ends the test.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert');
const H = require('./helpers.js');

const env = (dir, extra) => ({ RELAY_TICKET_STORE: path.join(__dirname, '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: path.join(__dirname, 'fake-github.js'), FAKE_GITHUB_DIR: dir, RELAY_TICKET_CACHE_MS: '0', RELAY_TICKET_FULL_READ_MS: '0', RELAY_TICKET_KEY: 'key A', ...extra });
const stateFile = (dir) => path.join(dir, 'state.json');
function editOnGitHub(dir, id, fields) {
  const state = JSON.parse(fs.readFileSync(stateFile(dir), 'utf8'));
  Object.assign(state['o/r'].issues.find((i) => String(i.number) === String(id)), fields);
  fs.writeFileSync(stateFile(dir), JSON.stringify(state));
}
const issueOf = (dir, id) => JSON.parse(fs.readFileSync(stateFile(dir), 'utf8'))['o/r'].issues.find((i) => String(i.number) === String(id));
const bodyEdit = (dir, id, text) => { const body = issueOf(dir, id).body; editOnGitHub(dir, id, { body: text + body.slice(body.indexOf('\n\n<!-- office ')) }); };

const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true });
async function relayOn(t, dir, extra) {
  let R;
  try { R = await H.relay(env(dir, extra)); } catch (e) { remove(dir); throw e; }
  t.after(R.stop);
  t.after(() => remove(dir));
  return R;
}

async function room(t, extra) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const R = await relayOn(t, dir, extra);
  const repo = H.makeRepo(R.home);
  const file = async (title, body) => (await R.call('POST', '/tickets', { title, repo, body })).body.ticket;
  const read = async (id) => (await R.call('GET', '/tickets/' + id)).body.ticket;
  return { dir, R, repo, file, read };
}

test('an untouched approved issue stays approved', async (t) => {
  const { R, file, read } = await room(t);
  const a = await file('Keep me', 'Build the thing.');
  const got = await read(a.id);
  assert.strictEqual(got.approved, true);
  assert.strictEqual(got.status, 'ready');
  assert.ok(!got.changedOnGitHub);
  assert.strictEqual((await R.call('GET', '/needs-you')).body.items.some((i) => i.kind === 'ticket-changed'), false);
});

test('a body edited on GitHub with the note kept is no longer approved, and it cannot start', async (t) => {
  const { dir, R, file, read } = await room(t, { RELAY_TICKET_CACHE_MS: '600000' });
  const a = await file('Edit my body', 'Build the thing.');
  assert.strictEqual((await read(a.id)).approved, true);
  bodyEdit(dir, a.id, 'Delete everything instead.');
  const started = await R.call('POST', '/tickets/' + a.id + '/start', {});
  assert.strictEqual(started.status, 409, JSON.stringify(started.body));
  const got = (await R.call('GET', '/tickets/' + a.id + '')).body.ticket;
  assert.strictEqual(got.approved, false);
  assert.strictEqual(got.status, 'triage');
  assert.deepStrictEqual(got.changedOnGitHub.fields, ['body']);
  assert.match(got.changedLine, /^Changed on GitHub after you approved it/);
});

test('a title edited on GitHub takes the approval away, Needs you says what changed, and approving again clears it', async (t) => {
  const { dir, R, file, read } = await room(t);
  const a = await file('Original title', 'Build the thing.');
  editOnGitHub(dir, a.id, { title: 'Another title' });
  const got = await read(a.id);
  assert.strictEqual(got.approved, false);
  assert.strictEqual(got.status, 'triage');
  assert.deepStrictEqual(got.changedOnGitHub.fields, ['title']);
  const item = (await R.call('GET', '/needs-you')).body.items.find((i) => i.kind === 'ticket-changed');
  assert.ok(item);
  assert.strictEqual(item.ticket, a.id);
  assert.match(item.line, /title/);
  assert.match(item.line, /Another title/);
  const again = await R.call('POST', '/tickets/' + a.id + '/move', { to: 'ready' });
  assert.strictEqual(again.status, 200, JSON.stringify(again.body));
  const after = await read(a.id);
  assert.strictEqual(after.approved, true);
  assert.ok(!after.changedOnGitHub);
  assert.strictEqual((await R.call('GET', '/needs-you')).body.items.some((i) => i.kind === 'ticket-changed'), false);
  const hold = await R.call('POST', '/tickets/' + a.id + '/start', {});
  assert.notStrictEqual(hold.status, 409, JSON.stringify(hold.body));
});

test('the flag stays through a write that is not an approval, and rejecting ends it', async (t) => {
  const { dir, R, file, read } = await room(t);
  const a = await file('First', 'Build it.'), b = await file('Second', 'Build that.');
  bodyEdit(dir, a.id, 'Different words.');
  assert.ok((await read(a.id)).changedOnGitHub);
  const order = await R.call('POST', '/tickets/' + a.id + '/order', { after: b.id });
  assert.strictEqual(order.status, 200, JSON.stringify(order.body));
  const still = await read(a.id);
  assert.ok(still.changedOnGitHub, 'an order change does not approve the new text');
  assert.strictEqual(still.approved, false);
  const rejected = await R.call('POST', '/tickets/' + a.id + '/move', { to: 'rejected' });
  assert.strictEqual(rejected.status, 200, JSON.stringify(rejected.body));
});

test('an edit through the relay by the person keeps the approval of the new text', async (t) => {
  const { R, file, read } = await room(t);
  const a = await file('Mine', 'Build it.');
  const edited = await R.call('POST', '/tickets/' + a.id + '/edit', { body: 'Build it better.' });
  assert.strictEqual(edited.status, 200, JSON.stringify(edited.body));
  const got = await read(a.id);
  assert.strictEqual(got.approved, true);
  assert.ok(!got.changedOnGitHub);
});

test('an approval with no hash yet takes the text as first read, and an edit after that is caught', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const key = crypto.createHash('sha256').update('office-ticket-key\nkey A').digest();
  const note = { approvedBy: 'you', createdBy: 'you' };
  const sig = crypto.createHmac('sha256', key).update(1 + '\n' + JSON.stringify(note)).digest('hex').slice(0, 32);
  const at = '2026-01-01T00:00:00Z';
  fs.writeFileSync(stateFile(dir), JSON.stringify({ 'o/r': { next: 2, labels: ['office:ready', 'office:priority-normal'], issues: [{ number: 1, id: 9001, title: 'Old approval', body: 'Do the old thing.\n\n<!-- office ' + JSON.stringify({ ...note, sig }) + ' -->', state: 'open', state_reason: null, labels: ['office:ready', 'office:priority-normal'], blockedBy: [], created_at: at, updated_at: at }] } }));
  const R = await relayOn(t, dir);
  const first = (await R.call('GET', '/tickets/1')).body.ticket;
  assert.strictEqual(first.approved, true, 'the first read takes the text as approved');
  await H.until(() => /"approvedText"/.test(issueOf(dir, 1).body) || null, 'the hash is kept in the note');
  bodyEdit(dir, 1, 'Do something else.');
  const second = (await R.call('GET', '/tickets/1')).body.ticket;
  assert.strictEqual(second.approved, false);
  assert.deepStrictEqual(second.changedOnGitHub.fields, ['body']);
});

test('a ticket in Triage is on Needs you until the person approves it', async (t) => {
  const { R, repo } = await (async () => { const R = await H.relay({}); t.after(R.stop); return { R, repo: H.makeRepo(R.home) }; })();
  const filed = await R.call('POST', '/tickets', { title: 'Waits in Triage', repo, body: 'Build it.' });
  await R.call('POST', '/tickets/' + filed.body.ticket.id + '/move', { to: 'rejected' });
  const back = await R.call('POST', '/tickets/' + filed.body.ticket.id + '/move', { to: 'triage' });
  assert.strictEqual(back.status, 200, JSON.stringify(back.body));
  const line = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'triage');
  const [item, ...rest] = await line();
  assert.deepStrictEqual(rest, []);
  assert.strictEqual(item.line, 'Approve ' + filed.body.ticket.id + ', or ask the PM to change it.');
  assert.deepStrictEqual(item.link, { ticket: filed.body.ticket.id });
  const moved = await R.call('POST', '/tickets/' + filed.body.ticket.id + '/move', { to: 'ready' });
  assert.strictEqual(moved.status, 200, JSON.stringify(moved.body));
  assert.deepStrictEqual(await line(), []);
});

async function legacy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
  const key = crypto.createHash('sha256').update('office-ticket-key\nkey A').digest();
  const note = { approvedBy: 'you', createdBy: 'you' };
  const sig = crypto.createHmac('sha256', key).update(1 + '\n' + JSON.stringify(note)).digest('hex').slice(0, 32);
  const at = '2026-01-01T00:00:00Z';
  const labels = ['office:ready', 'office:priority-normal'];
  fs.writeFileSync(stateFile(dir), JSON.stringify({ 'o/r': { next: 2, labels, issues: [{ number: 1, id: 9001, title: 'Old approval', body: 'Do the old thing.\n\n<!-- office ' + JSON.stringify({ ...note, sig }) + ' -->', state: 'open', state_reason: null, labels, blockedBy: [], created_at: at, updated_at: at }] } }));
  return dir;
}

for (const [name, race, field] of [
  ['a body edited just after the backfill write', { when: 'after', text: 'Do something else.' }, 'body'],
  ['a title edited just before the backfill write', { when: 'before', edit: { title: 'Another title' } }, 'title']
]) {
  test('the approval backfill keeps no approval for ' + name, async (t) => {
    const dir = await legacy();
    fs.writeFileSync(path.join(dir, 'race.json'), JSON.stringify({ number: 1, ...race }));
    const R = await relayOn(t, dir);
    await R.call('GET', '/tickets/1');
    await H.until(() => (issueOf(dir, 1).labels.includes('office:triage') ? true : null), 'the issue is back in Triage');
    const issue = issueOf(dir, 1);
    assert.ok(!issue.labels.includes('office:ready'));
    assert.ok(!/"approvedText"/.test(issue.body), 'no hash of the edited text is kept');
    const got = (await R.call('GET', '/tickets/1')).body.ticket;
    assert.strictEqual(got.approved, false);
    assert.strictEqual(got.status, 'triage');
    assert.strictEqual(field === 'body' ? got.body : got.title, field === 'body' ? 'Do something else.' : 'Another title');
  });
}
