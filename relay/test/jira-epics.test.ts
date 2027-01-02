// The epic dry run (relay/jira-epics.ts) on the fake Jira: each kind of epic gets its line, nothing is written, and nothing private is printed.
import test from 'node:test';
import assert from 'node:assert';
import { run, kindOf, changeOf } from '../jira-epics.ts';
import { start } from './fake-jira.ts';

const fakes: any[] = [];
test.after(() => Promise.all(fakes.map((f) => f.close())));
async function fake() { const f = await start({ project: 'ABC', issueTypes: ['Task', 'Epic'] }); fakes.push(f); return f; }
const via = (f) => ((url, init) => fetch(String(url).replace('https://acme.atlassian.net', f.url), init)) as typeof fetch;
const env = (f, over?) => ({ RELAY_JIRA_URL: 'https://acme.atlassian.net', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: f.user, RELAY_JIRA_TOKEN: f.token, ...over });
const auth = (f) => 'Basic ' + Buffer.from(f.user + ':' + f.token).toString('base64');
async function make(f, type, summary, labels: string[] = [], parent?: string) {
  const r = await fetch(f.url + '/rest/api/3/issue', { method: 'POST', headers: { authorization: auth(f), 'content-type': 'application/json' }, body: JSON.stringify({ fields: { project: { key: 'ABC' }, issuetype: { name: type }, summary, labels, ...(parent ? { parent: { key: parent } } : {}) } }) });
  assert.ok(r.ok, String(r.status));
  return ((await r.json()) as any).key as string;
}

test('a part epic, a jam epic, a roadmap epic and a plain epic each get the right line', async () => {
  const f = await fake();
  const part = await make(f, 'Epic', '2229 part 1: Do a piece');
  const jam = await make(f, 'Epic', 'Jam: the board is stuck', ['Jam']);
  const road = await make(f, 'Epic', 'Ship the room', ['b58-roadmap']);
  const plain = await make(f, 'Epic', 'A plain epic');
  await make(f, 'Task', 'Part two', [], part);
  await make(f, 'Task', 'Child of roadmap', [], road);
  await make(f, 'Task', 'Not an epic');
  const lines: string[] = [];
  const code = await run([], { env: env(f, { RELAY_JIRA_JAM_TYPE: 'Jam' }), doFetch: via(f) }, (l) => lines.push(l));
  assert.strictEqual(code, 0);
  assert.strictEqual(lines[0], part + '  part epic  1 child (ABC-5)  retype to Task, move 1 child under their real epic  2229 part 1: Do a piece');
  assert.strictEqual(lines[1], jam + '  jam  0 children  retype to Task  Jam: the board is stuck');
  assert.strictEqual(lines[2], road + '  roadmap  1 child (ABC-6)  leave  Ship the room');
  assert.strictEqual(lines[3], plain + '  other  0 children  leave  A plain epic');
  assert.match(lines[4], /^4 epics\. Nothing was written to Jira\.$/);
  assert.strictEqual(lines.length, 5);
});

test('a jam is also known by the kind in the room property', async () => {
  const f = await fake();
  const key = await make(f, 'Epic', 'Stuck');
  await fetch(f.url + '/rest/api/3/issue/' + key + '/properties/b58', { method: 'PUT', headers: { authorization: auth(f), 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'jam' }) });
  const lines: string[] = [];
  await run([], { env: env(f), doFetch: via(f) }, (l) => lines.push(l));
  assert.match(lines[0], /^ABC-1 {2}jam {2}0 children {2}retype to Task {2}Stuck$/);
});

test('no write request is sent', async () => {
  const f = await fake();
  const part = await make(f, 'Epic', '7 part 2: x');
  await make(f, 'Task', 'kid', [], part);
  const before = f.calls.length;
  await run([], { env: env(f), doFetch: via(f) }, () => {});
  const sent = f.calls.slice(before);
  assert.ok(sent.length > 0);
  assert.deepStrictEqual(sent.filter((c) => c.method !== 'GET'), []);
});

test('no site address, account or token is printed, also on an error', async () => {
  const f = await fake();
  await make(f, 'Epic', 'Visit https://acme.atlassian.net with me@example.com');
  const seen: string[] = [];
  const logs = console.error;
  console.error = (...a) => { seen.push(a.join(' ')); };
  try {
    await run([], { env: env(f), doFetch: via(f) }, (l) => seen.push(l));
    await run([], { env: env(f, { RELAY_JIRA_TOKEN: 'wrong-token' }), doFetch: via(f) }, (l) => seen.push(l));
  } finally { console.error = logs; }
  assert.ok(seen.length >= 2);
  for (const text of seen) for (const secret of ['acme.atlassian.net', f.token, 'wrong-token', 'me@example.com']) assert.ok(!text.includes(secret), secret + ' in: ' + text);
});

test('an unreadable Jira and an argument both exit 2; kind and change rules', async () => {
  const f = await fake();
  f.refuse();
  const oldErr = console.error;
  console.error = () => {};
  try {
    assert.strictEqual(await run([], { env: env(f), doFetch: via(f) }, () => {}), 2);
    assert.strictEqual(await run(['x'], { env: env(f), doFetch: via(f) }, () => {}), 2);
  } finally { console.error = oldErr; }
  assert.strictEqual(kindOf('Roadmap part 2', ['b58-roadmap'], null, 'jam'), 'roadmap');
  assert.strictEqual(kindOf('x', [], null, 'jam'), 'jam');
  assert.strictEqual(kindOf('x', [], null, undefined), 'other');
  assert.strictEqual(changeOf('other', 3), 'leave');
  assert.strictEqual(changeOf('jam', 2), 'retype to Task, move 2 children under a real epic');
});

test('a failed read of an epic property stops the run with exit 2 and does not class the epic as other', async () => {
  const f = await fake();
  await make(f, 'Epic', 'Stuck');
  const lines: string[] = [];
  const oldErr = console.error;
  console.error = () => {};
  try {
    const broken = ((url, init) => (String(url).includes('/properties/') ? Promise.resolve(new Response('{}', { status: 500 })) : via(f)(url, init))) as typeof fetch;
    assert.strictEqual(await run([], { env: env(f), doFetch: broken }, (l) => lines.push(l)), 2);
  } finally { console.error = oldErr; }
  assert.deepStrictEqual(lines, []);
});
