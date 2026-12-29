// relay/egress-refused.ts: the refused hosts of the egress log, for Health.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as refused from '../egress-refused.ts';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const LOG = [
  '2026-12-29T11:00:00 Egress: refused a.example:443',
  '2026-12-28T11:00:00 Egress: refused a.example:443',
  '2026-12-20T11:00:00 Egress: refused old.example:443',
  '2026-12-27T11:00:00 Egress: would refuse b.example:443',
  '2026-12-27T11:00:00 Egress: refused c.example:22 (only port 443)',
  '11:00:00 Egress: refused undated.example:443',
  '2026-12-29T11:00:00 Egress: listening',
  'garbage'
].join('\n');

test('hosts of the last 7 days are counted, newest times kept, old, undated and other lines left out', () => {
  const hosts = refused.parse(LOG, NOW - 7 * 24 * 3600 * 1000);
  assert.deepStrictEqual(hosts.map((h) => [h.host, h.count]), [['a.example:443', 2], ['b.example:443', 1], ['c.example:22', 1]]);
  assert.strictEqual(hosts[0].last, '2026-12-29T11:00:00Z');
  assert.deepStrictEqual(hosts[2].reasons, ['only port 443']);
  assert.ok(!hosts.some((h) => /old|undated/.test(h.host)));
});

test('view reads the file and its .1, says the mode, and is empty with no file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'egress-refused-'));
  const file = path.join(dir, 'refused.log');
  fs.writeFileSync(file + '.1', '2026-12-28T11:00:00 Egress: refused a.example:443\n');
  fs.writeFileSync(file, '2026-12-29T11:00:00 Egress: refused a.example:443\n');
  assert.deepStrictEqual(refused.view({ EGRESS_LOG: file, EGRESS_MODE: 'log' }, NOW), { mode: 'log', days: 7, hosts: [{ host: 'a.example:443', count: 2, last: '2026-12-29T11:00:00Z', reasons: [] }] });
  assert.deepStrictEqual(refused.view({}, NOW), { mode: 'enforce', days: 7, hosts: [] });
  assert.deepStrictEqual(refused.view({ EGRESS_LOG: path.join(dir, 'none') }, NOW).hosts, []);
});
