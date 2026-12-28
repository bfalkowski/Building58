// The room's liveness check lets an Update restart pass (ticket 1962). The probe in deploy/k8s/values.yaml (room.livenessCommand) runs here
// against a fake /health, with the mark relay/restart-mark.ts writes: a relay that answers passes, one that is down fails, and one that is
// down right after the mark passes until the mark is older than its window. The chart test needs helm and is skipped where it is not installed.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { CHART, readYaml, helmBin, render } from './k8s-chart.ts';
import * as restartMark from '../restart-mark.ts';

const values = () => readYaml(path.join(CHART, 'values.yaml')).room;
const bin = helmBin();
const needHelm = bin ? {} : { skip: 'helm is not installed: set HELM or install it to run this test' };

function probe(port: number, markFile: string, seconds = '300'): Promise<number | null> {
  const cmd: string[] = values().livenessCommand;
  return new Promise((resolve) => {
    const p = spawn(process.execPath.includes('bun') ? process.execPath : 'bun', cmd.slice(1), {
      env: { ...process.env, FORWARD_PORT: String(port), RELAY_UPDATE_MARK_FILE: markFile, RELAY_UPDATE_MARK_SECONDS: seconds },
      stdio: 'ignore',
    });
    p.on('exit', (code) => resolve(code));
  });
}
const serve = (status: number) => new Promise<http.Server>((r) => { const s = http.createServer((q, a) => { a.statusCode = status; a.end('x'); }).listen(0, '127.0.0.1', () => r(s)); });
const portOf = (s: http.Server) => (s.address() as any).port;
const free = async () => { const s = await serve(200); const p = portOf(s); await new Promise((r) => s.close(r)); return p; };

test('the liveness probe passes for an answering relay, fails for a down one, and passes for a down one only inside the Update window', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'b58-live-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mark = path.join(dir, 'update-restart');
  const up = await serve(200);
  t.after(() => up.close());
  assert.strictEqual(await probe(portOf(up), mark), 0, 'answers: passes');

  const dead = await free();
  assert.strictEqual(await probe(dead, mark), 1, 'down with no mark: fails');

  process.env.RELAY_UPDATE_MARK_FILE = mark;
  t.after(() => { delete process.env.RELAY_UPDATE_MARK_FILE; });
  assert.strictEqual(restartMark.set(), null);
  assert.strictEqual(await probe(dead, mark), 0, 'down inside the window after the mark: passes');

  restartMark.set(1);
  assert.strictEqual(await probe(dead, mark), 1, 'down after the window: fails');

  fs.writeFileSync(mark, 'not a time');
  assert.strictEqual(await probe(dead, mark), 1, 'a mark that is not a time: fails');

  const sick = await serve(503);
  t.after(() => sick.close());
  restartMark.set();
  assert.strictEqual(await probe(portOf(sick), mark), 0, 'answers 503 inside the window: passes');
  fs.rmSync(mark);
  assert.strictEqual(await probe(portOf(sick), mark), 1, 'answers 503 with no mark: fails');
});

test('restartMark.set reports a failure to write and never throws', () => {
  process.env.RELAY_UPDATE_MARK_FILE = '/nonexistent-folder/update-restart';
  try { assert.match(String(restartMark.set()), /ENOENT/); } finally { delete process.env.RELAY_UPDATE_MARK_FILE; }
});

test('the relay writes the mark just before each exit for a restart', () => {
  const root = path.join(import.meta.dirname, '..');
  const update = fs.readFileSync(path.join(root, 'update.ts'), 'utf8');
  assert.match(update, /restartMark\.set\(\);[^\n]*\n\s*terminal\.close\(\); process\.exit\(RESTART\)/);
  const terminal = fs.readFileSync(path.join(root, 'terminal.ts'), 'utf8');
  assert.match(terminal, /if \(supervised\) restartMark\.set\(\);\n\s*process\.exit\(supervised \? supervisorModule\.RESTART/);
});

test('the chart gives the room a liveness probe with that command, after the startup probe', needHelm, () => {
  const room = render(bin!).find((d) => d.kind === 'Deployment' && d.metadata.name === 'room').spec.template.spec.containers[0];
  assert.deepStrictEqual(room.livenessProbe.exec.command, values().livenessCommand);
  assert.ok(room.startupProbe, 'the startup probe gates it');
  const env = Object.fromEntries(room.env.map((e: any) => [e.name, e.value]));
  assert.strictEqual(env.RELAY_UPDATE_MARK_FILE, '/home/node/.office-world/update-restart');
  assert.ok(Number(env.RELAY_UPDATE_MARK_SECONDS) > Number(values().livenessProbe.periodSeconds) * values().livenessProbe.failureThreshold);
});
