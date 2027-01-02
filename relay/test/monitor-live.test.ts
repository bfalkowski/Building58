// The monitor's loop against the real tickets, config, store and gh module (relay/monitor.ts live), in a child relay process with its own
// state folder and a made-up gh, so a wrong argument, a wrong name or a wrong route fails here. The gh answers the issue list of one made-up
// repo and the pull request of its own. Look 1 stores the first look. Look 2 files the owner's issue and not the stranger's, the one with an
// office: label or the pull request in the list; the ticket waits in Triage with no priority and no kind, its first line is the Monitor line,
// the merged pull request the text names is its cause, and it is still in Triage after Autopilot's Approve Triage tickets by itself has run.
// Look 3 files nothing more. The plan is tested in relay/test/monitor.test.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'node:child_process';

const REPO = 'acme/widgets';

test('the loop reads the list through gh, files one Triage ticket for the owner\'s new issue, and files it once', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-live-')));
  const now = Date.parse('2027-01-02T12:00:00Z');
  const created = new Date(now + 10 * 60000).toISOString();
  const body = 'The export button does nothing on an empty list. It broke in #7, please look.';
  const issue = (n, extra?) => ({ number: n, title: 'Broken export ' + n, body, user: { login: 'pat' }, author_association: 'OWNER', labels: [], created_at: created, ...extra });
  const list = [issue(1), issue(2, { author_association: 'NONE' }), issue(3, { labels: [{ name: 'office:ticket' }] }), issue(4, { pull_request: {} })];
  fs.writeFileSync(path.join(dir, 'issues.json'), JSON.stringify(list));
  const gh = path.join(dir, 'gh');
  fs.writeFileSync(gh, `#!/usr/bin/env bun
const fs = require('fs');
const a = process.argv.slice(2).join(' ');
fs.appendFileSync(${JSON.stringify(path.join(dir, 'calls.log'))}, a + '\\n');
if (a.startsWith(${JSON.stringify('api repos/' + REPO + '/issues?state=open')})) process.stdout.write(fs.readFileSync(${JSON.stringify(path.join(dir, 'issues.json'))}, 'utf8'));
else if (a.startsWith(${JSON.stringify('api repos/' + REPO + '/pulls/7 ')})) process.stdout.write('2026-12-29T09:00:00Z\\n');
else { process.stderr.write('gh: Not Found (HTTP 404)'); process.exit(1); }
`);
  fs.chmodSync(gh, 0o755);
  const env = Object.assign({}, process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_STORE: '', GH_CMD: gh });
  for (const k of Object.keys(env)) if (k.startsWith('ROOM_SESSION_')) delete env[k];
  const script = `
    const config = await import('./config.ts');
    const monitor = await import('./monitor.ts');
    const tickets = await import('./tickets.ts');
    const before = monitor.settings();
    config.set({ values: { monitor: true, monitorRepos: '${REPO}', monitorLeast: 4, monitorFloor: 60, pmMayApprove: 'bug, tests', autopilotApproveTriage: true } });
    const on = monitor.settings();
    const now = ${now};
    const one = await monitor.tick('room', now);
    const two = await monitor.tick('room', now + 1000);
    const approved = await tickets.approveByItself('room');
    const three = await monitor.tick('room', now + 2000);
    const all = await tickets.listAll('room');
    process.stdout.write(JSON.stringify({ before, on, one, two, three, approved, all: all.map((t) => ({ id: t.id, title: t.title, status: t.status, priority: t.priority, kind: t.kind, body: t.body })) }));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8', cwd: path.join(import.meta.dirname, '..') });
  assert.strictEqual(child.status, 0, child.stderr);
  if (process.env.SHOW_CHILD) console.error(child.stderr);
  const got = JSON.parse(child.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(got.before, { on: false, repos: [], least: 10, floor: 50 }, 'it is off by default, with 10 tickets and 50 percent');
  assert.deepStrictEqual(got.on, { on: true, repos: [REPO], least: 4, floor: 60 });
  assert.deepStrictEqual([got.one, got.two, got.three], [0, 1, 0], 'look 1 is the first look, look 2 files one ticket, look 3 files nothing more');
  assert.strictEqual(got.all.length, 1, 'only the owner\'s issue was filed');
  const t = got.all[0];
  assert.strictEqual(t.title, 'Issue 1: Broken export 1');
  assert.strictEqual(t.status, 'triage');
  assert.ok(!t.priority || t.priority === 'none' || t.priority === null, 'no priority: ' + t.priority);
  assert.ok(!t.kind, 'no kind');
  assert.strictEqual(t.body.split('\n')[0], 'Monitor: ' + REPO + '#1');
  assert.match(t.body, /\nCause: acme\/widgets PR 7, merged 2026-12-29, as the issue says\./);
  assert.deepStrictEqual(got.approved, [], 'Approve Triage tickets by itself does not move it');
  const calls = fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n');
  assert.ok(calls.some((c) => c.startsWith('api repos/' + REPO + '/issues?state=open&sort=created&direction=desc&per_page=30')));
});

test('needsOf gives one low line a day with the count while issues wait, none when nothing waits or the switch is off, and a new id on the next day', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-wait-')));
  const env = Object.assign({}, process.env, { RELAY_STATE_DIR: dir, RELAY_TICKET_STORE: '' });
  for (const k of Object.keys(env)) if (k.startsWith('ROOM_SESSION_')) delete env[k];
  const script = `
    const config = await import('./config.ts');
    const monitor = await import('./monitor.ts');
    const store = await import('./monitor-store.ts');
    const plan = await import('./needs-you-plan.ts');
    const day = Date.parse('2027-01-02T08:00:00Z');
    config.set({ values: { monitor: true, monitorRepos: '${REPO}' } });
    config.set({ values: { monitorRepos: '${REPO} acme/other' } });
    const none = monitor.needsOf('room', day);
    store.repoOf('room', '${REPO}').waiting = 2;
    store.repoOf('room', 'acme/other').waiting = 3;
    store.repoOf('room', 'acme/dropped').waiting = 7;
    const five = monitor.needsOf('room', day);
    const same = monitor.needsOf('room', day + 3600000);
    const next = monitor.needsOf('room', day + 86400000);
    store.repoOf('room', 'acme/other').waiting = 0;
    store.repoOf('room', '${REPO}').waiting = 1;
    config.set({ values: { monitorRepos: '${REPO}' } });
    const one = monitor.needsOf('room', day);
    config.set({ values: { monitor: false } });
    const off = monitor.needsOf('room', day);
    const listed = plan.listOf({ monitor: five }).filter((i) => i.kind === 'monitor-waiting');
    process.stdout.write(JSON.stringify({ none, five, same, next, one, off, listed: listed.map((i) => [i.id, plan.severityOf(i.kind)]) }));
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8', cwd: path.join(import.meta.dirname, '..') });
  assert.strictEqual(child.status, 0, child.stderr);
  const got = JSON.parse(child.stdout.trim().split('\n').pop());
  assert.deepStrictEqual(got.none, [], 'nothing waits');
  assert.strictEqual(got.five.length, 1);
  assert.strictEqual(got.five[0].kind, 'monitor-waiting');
  assert.match(got.five[0].line, /^5 issues wait /);
  assert.strictEqual(got.same[0].id, got.five[0].id, 'the same day, the same item');
  assert.notStrictEqual(got.next[0].id, got.five[0].id, 'the next day, a new item');
  assert.match(got.one[0].line, /^1 issue waits /);
  assert.deepStrictEqual(got.off, [], 'the switch is off');
  assert.deepStrictEqual(got.listed, [['monitor-waiting 2027-01-02', 'low']]);
});
