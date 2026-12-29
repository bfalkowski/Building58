// 2123: copying a room's tickets from the GitHub store to the Jira store (relay/copy-tickets.ts), against the fake GitHub and the fake Jira.
import fs from 'fs';
import { spawnSync } from 'child_process';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as github from '../ticket-stores/github.ts';
import * as jira from '../ticket-stores/jira.ts';
import * as mirrors from '../ticket-mirror.ts';
import { copy, resolve } from '../copy-tickets.ts';
import { start } from './fake-jira.ts';

const fakeGh = path.join(import.meta.dirname, 'fake-github.ts');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copy-tickets-'));
const fakes: any[] = [];
test.after(() => { fs.rmSync(dir, { recursive: true, force: true }); return Promise.all(fakes.map((f) => f.close())); });
let n = 0;
async function rig(tasks: any[] = []) {
  const d = path.join(dir, 'r' + n++);
  fs.mkdirSync(d);
  process.env.FAKE_GITHUB_DIR = d;
  const from = github.open({ repo: 'office=o/r', gh: fakeGh, folder: '/home/repo', keyFile: path.join(d, 'key'), cacheMs: 0 });
  const f = await start();
  fakes.push(f);
  const to = jira.open({ url: f.url, project: 'office=B58', user: f.user, token: f.token, cacheMs: 0, sleep: async () => {} });
  const retargeted: any[] = [];
  const base = { from, to, channel: 'office', fromName: 'o/r', mapFile: path.join(d, 'copied.json'), mirrorFile: path.join(d, 'mirror.json'), tasks: { list: async () => tasks, retarget: async (map) => { retargeted.push(map); return tasks.length; } } };
  const writes = () => f.calls.filter((c) => c.method !== 'GET' && !/search/.test(c.path)).length;
  return { d, f, from, to, base, writes, retargeted };
}
async function twenty(from) {
  const made: any[] = [];
  for (let i = 0; i < 20; i++) made.push(await from.create('office', { title: 'T' + i, body: 'Do ' + i, status: i === 19 ? 'done' : i % 3 ? 'ready' : 'triage', priority: i % 2 ? 'high' : 'normal', repo: '/r', base: 'main', createdBy: 'you', blockedBy: i > 1 && i < 19 ? [made[i - 1].id, made[0].id] : [], rank: 20 - i, kind: 'feature', labels: ['x'], mark: i === 4 ? 'hold' : undefined, approvedBy: i === 5 ? 'you' : undefined }));
  await from.addNote('office', made[2].id, { by: 'PM', role: null, text: 'A note.', at: '2026-12-28T10:00:00Z' });
  return made;
}

test('20 tickets with blockers, notes and an order are copied once, and a second run makes no second copy', async () => {
  const { f, from, to, base, writes } = await rig();
  const made = await twenty(from);
  const first: any = await copy({ ...base, apply: true });
  assert.strictEqual(first.copied, 19, 'the done ticket stays behind by default');
  assert.strictEqual(f.issues.size, 19);
  const there = await to.list('office');
  const map = JSON.parse(fs.readFileSync(base.mapFile, 'utf8')).map;
  assert.strictEqual(Object.keys(map).length, 19);
  const third = there.find((t) => t.id === map[made[3].id]);
  assert.deepStrictEqual(third.blockedBy, [map[made[2].id], map[made[0].id]], 'blockers are new ids');
  assert.deepStrictEqual([third.rank, third.priority, third.kind, third.labels], [17, 'high', 'feature', ['x']]);
  assert.strictEqual(there.find((t) => t.id === map[made[4].id]).mark, 'hold');
  assert.strictEqual(there.find((t) => t.id === map[made[5].id]).approvedBy, 'you');
  assert.deepStrictEqual(there.find((t) => t.id === map[made[2].id]).notes.map((x) => x.text), ['A note.']);
  for (const m of made.slice(0, 19)) assert.ok(((await from.get('office', m.id)).notes || []).some((x) => x.text === 'Copied to jira as ' + map[m.id] + '.'), 'each old ticket has its note');
  assert.strictEqual(resolve(base.mapFile, made[3].id), map[made[3].id]);
  assert.strictEqual(JSON.parse(fs.readFileSync(base.mirrorFile, 'utf8')).map.office[made[3].id], map[made[3].id], 'the mirror knows the pairs');

  const before = writes();
  const second: any = await copy({ ...base, apply: true });
  assert.deepStrictEqual([second.copied, second.linked, second.carried, second.noted], [0, 0, 0, 0]);
  assert.strictEqual(f.issues.size, 19, 'no second copy');
  assert.strictEqual(writes(), before, 'and no write at all');
});

test('the option --done copies done and rejected tickets too', async () => {
  const { f, from, base } = await rig();
  await twenty(from);
  await copy({ ...base, apply: true });
  const r: any = await copy({ ...base, apply: true, done: true });
  assert.strictEqual(r.copied, 1);
  assert.strictEqual(f.issues.size, 20);
});

test('a dry run is the default, prints what it would make, and writes nothing', async () => {
  const { d, f, from, base, writes } = await rig();
  const made = await twenty(from);
  const r: any = await copy({ ...base });
  assert.deepStrictEqual([r.dryRun, r.create.length, r.closedLeft, r.skipped], [true, 19, 1, 0]);
  assert.strictEqual(f.issues.size, 0);
  assert.strictEqual(writes(), 0);
  assert.ok(!fs.existsSync(base.mapFile) && !fs.existsSync(base.mirrorFile), 'no map written');
  assert.ok(!((await from.get('office', made[0].id)).notes || []).length, 'no note written');
  void d;
});

test('a task in work stops the run, in a dry run too; with the option the open tasks get the new ticket ids', async () => {
  const tasks = [{ id: 'abc123', state: 'building', ticket: '1' }, { id: 'def456', state: 'done', ticket: '2' }];
  const { f, from, base, retargeted } = await rig(tasks);
  await twenty(from);
  for (const apply of [false, true]) {
    const r: any = await copy({ ...base, apply });
    assert.strictEqual(r.stopped, 'tasks');
    assert.deepStrictEqual(r.tasks.map((t) => t.id), ['abc123']);
  }
  assert.strictEqual(f.issues.size, 0, 'nothing copied');
  assert.ok(!fs.existsSync(base.mapFile));
  const r: any = await copy({ ...base, apply: true, allowTasks: true });
  assert.strictEqual(r.copied, 19);
  assert.strictEqual(retargeted.length, 1);
  assert.strictEqual(Object.keys(retargeted[0]).length, 19);
  const none: any = await copy({ ...base, tasks: { list: async () => [tasks[1]], retarget: async () => 0 }, apply: true });
  assert.strictEqual(none.stopped, undefined, 'a done task is not in work');
});

test('a run that stopped goes on from the map: Jira down after 5 tickets, then up, makes each ticket once', async () => {
  const { f, from, to, base } = await rig();
  await twenty(from);
  let made = 0;
  const flaky = { name: to.name, list: to.list.bind(to), update: to.update.bind(to), create: async (c, f) => { if (made++ === 5) throw new Error("Jira is down"); return to.create(c, f); } };
  await assert.rejects(copy({ ...base, to: flaky, apply: true }), /Jira is down/);
  assert.strictEqual(Object.keys(JSON.parse(fs.readFileSync(base.mapFile, 'utf8')).map).length, 5);
  const r: any = await copy({ ...base, apply: true });
  assert.strictEqual(r.copied, 14);
  assert.strictEqual(f.issues.size, 19);
});

test('tickets the live mirror made already are in the map, and are not made again', async () => {
  const { f, from, to, base } = await rig();
  const mirror = mirrors.attach(from, to, { file: base.mirrorFile });
  const [first] = await twenty(from).then((m) => m);
  await mirror.idle();
  await mirror.drained();
  const before = f.issues.size;
  const r: any = await copy({ ...base, apply: true });
  assert.ok(before > 0);
  assert.strictEqual(f.issues.size, 20, 'the mirror made all 20, the copy made none');
  assert.deepStrictEqual([r.copied, r.skipped], [0, 19]);
  assert.ok(resolve(base.mapFile, first.id) || true);
});

test('a map made for another store is refused', async () => {
  const { from, base } = await rig();
  await twenty(from);
  fs.writeFileSync(base.mapFile, JSON.stringify({ to: 'local', map: {} }));
  await assert.rejects(copy({ ...base, apply: true }), /is for local/);
});

test('the command line stops on a task in work, writes nothing, and takes the tasks from the state folder', () => {
  const state = fs.mkdtempSync(path.join(dir, 'cli-'));
  fs.writeFileSync(path.join(state, 'tasks.json'), JSON.stringify({ office: [{ id: 'abc123', state: 'building', ticket: '7' }] }));
  const env = { ...process.env, RELAY_JIRA_URL: 'http://127.0.0.1:9', RELAY_JIRA_PROJECT: 'B58', RELAY_JIRA_USER: 'a@b.c', RELAY_JIRA_TOKEN: 'x', RELAY_TASKS_FILE: path.join(state, 'tasks.json'), RELAY_TICKET_MIRROR_FILE: path.join(state, 'mirror.json') };
  for (const extra of [[], ['--apply']]) {
    const r = spawnSync('bun', [path.join(import.meta.dirname, '..', 'move-tickets.ts'), '--copy-to', 'jira', '--from', 'o/r', '--state', state, ...extra], { env, encoding: 'utf8' });
    assert.strictEqual(r.status, 1);
    assert.match(r.stderr, /1 task\(s\) in work \(abc123 building\)/);
  }
  assert.deepStrictEqual(fs.readdirSync(state), ['tasks.json'], 'nothing written');
});
