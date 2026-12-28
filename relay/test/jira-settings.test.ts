// The Jira store settings (relay/jira-settings.ts) and the egress list: the token stays out of errors and logs,
// a bad setting gets one line, and the proxy allows the one host of RELAY_JIRA_URL and no other.
import net from 'net';
import test from 'node:test';
import assert from 'node:assert';
import * as proxy from '../egress-proxy.ts';
import { readJira, redactJira } from '../jira-settings.ts';
import { scrub } from '../scrub.ts';

const TOKEN = 'ATATT' + '3xFfGF0abcdefghijklmnopqrstuvwxyz0123456789_-AB=C';
const ENV = { RELAY_JIRA_URL: 'https://Acme.atlassian.net/', RELAY_JIRA_PROJECT: 'ABC', RELAY_JIRA_USER: 'me@example.com', RELAY_JIRA_TOKEN: TOKEN };

test('good settings are read; each bad one gets one line without the token', () => {
  const ok: any = readJira(ENV);
  assert.strictEqual(ok.settings.host, 'acme.atlassian.net');
  assert.strictEqual(ok.settings.url, 'https://acme.atlassian.net');
  const bad = [
    { RELAY_JIRA_URL: 'http://acme.atlassian.net' }, { RELAY_JIRA_URL: 'https://me:pw@acme.atlassian.net' }, { RELAY_JIRA_URL: 'https://localhost' },
    { RELAY_JIRA_URL: 'https://acme.atlassian.net:8443' }, { RELAY_JIRA_URL: '' }, { RELAY_JIRA_PROJECT: 'abc' }, { RELAY_JIRA_PROJECT: '' },
    { RELAY_JIRA_USER: 'nobody' }, { RELAY_JIRA_TOKEN: '' }
  ];
  for (const b of bad) {
    const r: any = readJira({ ...ENV, ...b });
    assert.ok(!r.settings, JSON.stringify(b));
    assert.ok(!r.error.includes('\n') && !r.error.includes(TOKEN), r.error);
  }
});

test('the token never shows in an error text or a log line', () => {
  const basic = Buffer.from(ENV.RELAY_JIRA_USER + ':' + TOKEN).toString('base64');
  const text = 'GET https://acme.atlassian.net/rest/api failed: 401 token ' + TOKEN + ' Authorization: Basic ' + basic;
  const out = redactJira(text, ENV);
  assert.ok(!out.includes(TOKEN) && !out.includes(basic) && !out.includes(basic.slice(0, 20)), out);
  assert.match(out, /401/);
  assert.ok(!scrub('x ' + TOKEN + ' y').includes(TOKEN), 'the scrub knows the shape with no env');
});

test('the proxy allows the host of RELAY_JIRA_URL and nothing wider', () => {
  const base = proxy.loadHosts({}).size;
  const hosts = proxy.loadHosts(ENV);
  assert.ok(hosts.has('acme.atlassian.net'));
  assert.strictEqual(hosts.size, base + 1);
  for (const h of ['other.atlassian.net', 'atlassian.net', 'evil.example', 'acme.atlassian.net.evil.example']) assert.ok(!hosts.has(h), h);
  assert.strictEqual(proxy.loadHosts({ RELAY_JIRA_URL: 'http://acme.atlassian.net' }).size, base, 'not https adds nothing');
  assert.strictEqual(proxy.loadHosts({ RELAY_JIRA_URL: 'https://*.atlassian.net' }).size, base, 'no wildcard');
});

test('a running proxy tunnels the Jira site and refuses another host', async () => {
  const lines = [];
  const echo = net.createServer((s) => s.pipe(s));
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const connect = () => net.connect((echo.address() as net.AddressInfo).port, '127.0.0.1');
  const server = proxy.createProxy({ hosts: proxy.loadHosts(ENV), enforce: true, connect, lookup: async () => ['203.0.113.10'], write: (l) => lines.push(l) });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const status = (authority) => new Promise<number>((resolve) => {
    const s = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1', () => s.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n'));
    s.once('data', (d) => { resolve(Number(String(d).split(' ')[1])); s.destroy(); });
  });
  assert.strictEqual(await status('acme.atlassian.net:443'), 200);
  assert.strictEqual(await status('other.atlassian.net:443'), 403);
  assert.ok(lines.some((l) => l.includes('other.atlassian.net')));
  server.close(); echo.close();
});
