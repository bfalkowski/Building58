// Test output and screenshots attached to the Jira issue (relay/jira-attachments.ts, ticket 2258 part 7), in both modes, with the real Jira store against the fake Jira.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as memory from './memory-store.ts';
import * as mirrors from '../ticket-mirror.ts';
import * as jira from '../ticket-stores/jira.ts';
import { create, pathsOf, read } from '../jira-attachments.ts';
import { wrap } from '../jira-outbox.ts';
import { start } from './fake-jira.ts';
import { fakeClock } from './fake-clock.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-attach-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
const fields = () => ({ title: 'A', body: 'B', status: 'started', priority: 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: [] });
const KEY = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0x80]), Buffer.from('IHDR')]);

function worktree() {
  const root = fs.mkdtempSync(path.join(dir, 'wt-'));
  fs.mkdirSync(path.join(root, 'evidence'));
  fs.writeFileSync(path.join(root, 'evidence', 'tests.txt'), 'ok 12 tests\nGITHUB_TOKEN=' + KEY + '\nlast line\n');
  fs.writeFileSync(path.join(root, 'evidence', 'room.png'), PNG);
  fs.writeFileSync(path.join(root, 'evidence', 'big.log'), 'x'.repeat(5000));
  return root;
}
const body = (...paths: string[]) => '## Summary\nx\n## Evidence\nI ran the tests.\n' + paths.map((p) => 'Attach: ' + p).join('\n') + '\n## Other\nAttach: evidence/other.txt\n';

async function storeMode() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const store = wrap(inner, { clock: fakeClock(), file: path.join(dir, 'outbox-' + n++ + '.json'), env: {} });
  const made = await store.create('p', fields());
  await store.list('p');
  const sink = create({ sink: store, file: path.join(dir, 'att-' + n++ + '.json'), log: () => {}, limit: 1000 });
  return { f, sink, key: made.id, jiraKey: made.id, settle: () => store.idle(), made };
}
async function mirrorMode() {
  const f = await start({ project: 'B58' });
  fakes.push(f);
  const mirrorStore = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const room: any = memory.open();
  const mirror = mirrors.attach(room, mirrorStore, { file: path.join(dir, 'm-' + n++ + '.json'), clock: fakeClock(), retryMs: 5, maxRetryMs: 10 });
  const made = await room.create('p', fields());
  await mirror.idle();
  const through = { addNote: async (c, id, note) => { mirror.comment(c, id, note); }, putAttachment: async (c, id, file) => { mirror.attachment(c, id, file); } };
  const sink = create({ sink: through, file: path.join(dir, 'att-' + n++ + '.json'), log: () => {}, limit: 1000 });
  return { f, sink, key: made.id, jiraKey: mirror.mirrorId('p', made.id), settle: () => mirror.idle(), made };
}

for (const [mode, rig] of [['store', storeMode], ['mirror', mirrorMode]] as const) {
  test(mode + ': a file under the limit is attached once after the scrub, a file over it is not and the comment says so', async () => {
    const r: any = await rig();
    const root = worktree();
    const task: any = { id: 't', ticket: r.key, ticketAt: 'x', worktree: root };
    const got = { body: body('evidence/tests.txt', 'evidence/room.png', 'evidence/big.log') };
    await r.sink.observe('p', task, got);
    await r.sink.observe('p', task, got);
    await r.settle();
    const issue = r.f.issues.get(r.jiraKey);
    const names = (issue.attachments || []).map((a) => a.filename).sort();
    assert.deepStrictEqual(names, ['room.png', 'tests.txt'], 'each small file once, the big one not at all');
    const tests = issue.attachments.find((a) => a.filename === 'tests.txt').content.toString('utf8');
    assert.match(tests, /ok 12 tests/);
    assert.doesNotMatch(tests, /ghp_/, 'the key is scrubbed');
    assert.ok(issue.attachments.find((a) => a.filename === 'room.png').content.equals(PNG), 'a picture is sent as it is');
    const said = (issue.comments as any[]).map((c) => JSON.stringify(c.body));
    assert.strictEqual(said.length, 1, 'one comment, not one for each look');
    assert.match(said[0], /Not attached: big\.log: it is 5000 bytes, over the limit of 1000 bytes/);
  });

  test(mode + ': a path outside the worktree, a type not allowed, a missing file and a picture with a key are left out, and the queue goes on', async () => {
    const r: any = await rig();
    const root = worktree();
    fs.writeFileSync(path.join(dir, 'secret.txt'), 'outside');
    fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(root, 'evidence', 'link.txt'));
    fs.writeFileSync(path.join(root, 'evidence', 'run.sh'), 'echo hi');
    fs.writeFileSync(path.join(root, 'evidence', 'keyed.png'), Buffer.concat([PNG, Buffer.from(' ' + KEY)]));
    const task: any = { id: 't', ticket: r.key, ticketAt: 'x', worktree: root };
    await r.sink.observe('p', task, { body: body('../secret.txt', 'evidence/link.txt', 'evidence/run.sh', 'evidence/none.txt', 'evidence/keyed.png', 'evidence/tests.txt') });
    await r.settle();
    const issue = r.f.issues.get(r.jiraKey);
    assert.deepStrictEqual((issue.attachments || []).map((a) => a.filename), ['tests.txt']);
    assert.match(JSON.stringify(issue.comments[0].body), /keyed\.png: its bytes hold a key shape/);
  });
}

test('a refused attachment is logged, does not throw, and the next file and comment still go', async () => {
  const f = await start({ project: 'B58', refuseAttachments: true });
  fakes.push(f);
  const inner = jira.open({ url: f.url, project: 'p=B58', user: f.user, token: f.token, key: 'k', cacheMs: 0 });
  const store = wrap(inner, { clock: fakeClock(), file: path.join(dir, 'outbox-' + n++ + '.json'), env: {} });
  const made = await store.create('p', fields());
  await store.list('p');
  const lines: string[] = [];
  const sink = create({ sink: store, file: path.join(dir, 'att-' + n++ + '.json'), log: (l: string) => lines.push(l), limit: 1000 });
  const task: any = { id: 't', ticket: made.id, ticketAt: 'x', worktree: worktree() };
  await sink.observe('p', task, { body: body('evidence/tests.txt', 'evidence/big.log') });
  await store.idle();
  assert.strictEqual((f.issues.get(made.id).attachments || []).length, 0);
  assert.strictEqual(f.issues.get(made.id).comments.length, 1, 'the comment about the big file still went');
});

test('pathsOf reads only the Evidence section, and read keeps to the worktree and the limit', () => {
  assert.deepStrictEqual(pathsOf(body('a.txt', 'b.png')), ['a.txt', 'b.png']);
  assert.deepStrictEqual(pathsOf('## Summary\nAttach: a.txt\n'), []);
  const root = worktree();
  assert.ok('data' in read(root, 'evidence/tests.txt', 1000));
  assert.ok(!('data' in read(root, '../x.txt', 1000)));
  assert.ok(!('data' in read(root, '/etc/hostname.txt', 1000)));
  assert.ok(!('data' in read(root, 'evidence/tests.txt', 5)), 'a limit of 5 bytes refuses it');
});
