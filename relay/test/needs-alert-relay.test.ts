// The push for a high item left alone, on a real relay (relay/needs-alert.ts, begun by relay/worker.ts): a memory kill the
// metrics file holds is a high item on Needs you, and with the page closed (no lease) the webhook gets the push, then the
// second push, and the relay keeps that it sent two. The rules are in needs-alert-plan.test.ts and needs-alert.test.ts.
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, until } from './helpers.ts';

test('a high item on a real relay, with the page closed, sends two pushes', async (t) => {
  const got = [];
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => { got.push(JSON.parse(text).what); res.writeHead(200).end('ok'); });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-needs-alert-relay-')));
  const metrics = path.join(home, 'metrics.json'), kept = path.join(home, 'needs-alert.json');
  const now = 1800000000000;
  fs.writeFileSync(metrics, JSON.stringify({ room: [[now - 60000, 0, 0, 0, 0, 0, 0, 0], [now - 30000, 0, 0, 0, 0, 0, 0, 1]] }));
  const R = await relay({ RELAY_ALERT_URL: 'http://127.0.0.1:' + (server.address() as any).port + '/topic', RELAY_NEEDS_ALERT_MS: '1500', RELAY_NEEDS_ALERT_TICK_MS: '200', RELAY_METRICS_FILE: metrics, RELAY_NEEDS_ALERT_FILE: kept }, home);
  t.after(async () => { await R.kill().catch(() => {}); fs.rmSync(home, { recursive: true, force: true }); });
  const items = (await R.call('GET', '/needs-you')).body.items;
  assert.deepStrictEqual(items.map((i) => i.kind + '/' + i.severity), ['oom/high']);
  await until(() => got.length >= 2, 'the second push');
  assert.match(got[0], /^Needs you: The system killed a program/);
  assert.match(got[1], /^Still on Needs you: The system killed a program/);
  await until(() => Object.values<any>(JSON.parse(fs.readFileSync(kept, 'utf8'))).every((x) => x.sent === 2), 'the relay to keep that it sent two');
  assert.strictEqual(got.length, 2);
});
