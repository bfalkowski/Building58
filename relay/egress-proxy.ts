// The egress proxy: the room's only way out (compose.yaml). The room is on a network with no other route, and its
// tools read HTTPS_PROXY (the relay's own Node requests too, with NODE_USE_ENV_PROXY). It tunnels
// a CONNECT to a host on the list in relay/egress-hosts.json, port 443 only, plus the host of RELAY_ACCESS_TEAM
// in remote mode, plus the one host of RELAY_JIRA_URL (an https address; nothing wider, no wildcard). It answers any other request with 405, since sessions need only HTTPS.
//
// EGRESS_MODE is enforce (the default) or log. In enforce mode a host off the list gets 403 and each refusal is
// logged. In log mode a host off the list is still tunneled, and its first connection is logged as "would
// refuse", so the person can read which hosts a new room really uses before enforcing.
//
// In both modes it refuses, with 403 and a "refused" line: a port other than 443, a target that is an address
// and not a name, and a name with no public address. A public address is one outside the loopback, private,
// link-local (the cloud metadata address 169.254.169.254), shared (CGNAT), unique-local, multicast and other
// special ranges in BLOCKED. The proxy looks the name up itself and dials the public address it checked, never
// the name, so a second lookup cannot send the tunnel somewhere else. A name that does not resolve gets 502.
//
// Each line goes to stdout and, with EGRESS_LOG set, is appended to that file. The room's
// forwarder (relay/container-forward.ts) follows the file and prints its lines in the relay's log
// (relay/egress-tail.ts). Past EGRESS_LOG_MAX bytes (1 MiB) the file is moved to <file>.1 and a new one starts.
// A refusal answers 403 with one line, as the status text and the body: "Egress refused <host>:443: ..." with the reason. A tool
// that prints the proxy's answer shows it to the session that was refused; one that keeps only the code does not. Each log line starts with the date and
// time (UTC), so relay/egress-refused.ts can count a week of refusals for Health. EGRESS_MODE is the person's setting on the
// server: the room never changes it.
// EGRESS_PORT sets the port (3128). The list is read once at start, so a change to it needs a new image.
// The one list is relay/egress-hosts.json: to allow a host, add its name there and rebuild (docker compose up -d --build).
import fs from 'fs';
import http from 'http';
import dns from 'dns';
import net from 'net';
import path from 'path';
import { oneLine } from './clean.ts';
import { jiraHost } from './jira-settings.ts';

const LIST = path.join(import.meta.dirname, 'egress-hosts.json');
const PORT_ALLOWED = 443;
const LOG_MAX = Number(process.env.EGRESS_LOG_MAX) > 0 ? Number(process.env.EGRESS_LOG_MAX) : 1024 * 1024;

const BLOCKED = new net.BlockList();
for (const [a, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) BLOCKED.addSubnet(a, bits, 'ipv4');
for (const [a, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2002::', 16], ['100::', 64]] as const) BLOCKED.addSubnet(a, bits, 'ipv6');
const EMBEDS_V4 = /^(?:::ffff:|64:ff9b::)(?:(\d+\.\d+\.\d+\.\d+)|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/i;

function isPublic(address) {
  const kind = net.isIP(address);
  if (kind === 4) return !BLOCKED.check(address, 'ipv4');
  if (kind !== 6) return false;
  const m = EMBEDS_V4.exec(address);
  if (m) {
    const v4 = m[1] || [parseInt(m[2], 16) >> 8, parseInt(m[2], 16) & 255, parseInt(m[3], 16) >> 8, parseInt(m[3], 16) & 255].join('.');
    return !BLOCKED.check(v4, 'ipv4');
  }
  return !BLOCKED.check(address, 'ipv6');
}

const lookupAll = (host) => dns.promises.lookup(host, { all: true, verbatim: true }).then((list) => list.map((x) => x.address));

const hostOf = (v) => String(v || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');

function loadHosts(env, file?) {
  const list = JSON.parse(fs.readFileSync(file || LIST, 'utf8'));
  if (!Array.isArray(list) || !list.every((h) => typeof h === 'string' && /^[a-z0-9.-]+$/.test(h))) throw new Error('The list of hosts must be a JSON array of host names.');
  const team = hostOf(env && env.RELAY_ACCESS_TEAM);
  const jira = jiraHost(env && env.RELAY_JIRA_URL);
  return new Set(list.concat(/^[a-z0-9.-]+$/.test(team) ? [team] : [], jira ? [jira] : []));
}

function target(authority) {
  const m = /^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/.exec(String(authority || ''));
  return m ? { host: (m[1] || m[2]).toLowerCase(), port: Number(m[3]) } : null;
}

function fileLog(file, max) {
  return (line) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > max) fs.renameSync(file, file + '.1');
      fs.appendFileSync(file, line + '\n');
    } catch (e) { console.error('Egress: the log file ' + file + ' cannot be written: ' + e.message); }
  };
}

function createProxy(options) {
  const hosts = options.hosts, enforce = !!options.enforce, connect = options.connect || ((port, address) => net.connect(port, address));
  const lookup = options.lookup || lookupAll;
  const seen = new Set<any>();
  const say = (text) => {
    const line = new Date().toISOString().slice(0, 19) + ' Egress: ' + text;
    console.log(line);
    if (options.write) options.write(line);
  };
  const refuse = (client, name, why) => {
    say('refused ' + oneLine(name, 120) + (why ? ' (' + why + ')' : ''));
    const words = 'Egress refused ' + oneLine(name, 120).replace(/[^\x20-\x7e]/g, '') + (why ? ': ' + why : ': the host is not on the list in relay/egress-hosts.json. Ask the person to add it.');
    client.end('HTTP/1.1 403 ' + words + '\r\nContent-Type: text/plain\r\nContent-Length: ' + (words.length + 1) + '\r\nConnection: close\r\n\r\n' + words + '\n');
  };
  const server = http.createServer((req, res) => {
    res.writeHead(405, { Allow: 'CONNECT' });
    res.end('Only CONNECT to an allowed host is answered here.\n');
  });
  server.on('connect', async (req, client, head) => {
    client.on('error', () => client.destroy());
    const t = target(req.url);
    const name = t ? t.host + ':' + t.port : oneLine(req.url, 80);
    if (!t) { refuse(client, name, 'not host:port'); return; }
    if (t.port !== PORT_ALLOWED) { refuse(client, name, 'only port 443'); return; }
    if (net.isIP(t.host)) { refuse(client, name, 'an address, not a name'); return; }
    const listed = hosts.has(t.host);
    if (!listed && enforce) { refuse(client, name, ''); return; }
    if (!listed && !seen.has(name)) say('would refuse ' + oneLine(name, 120));
    seen.add(name);
    let addresses;
    try { addresses = await lookup(t.host); } catch (e) { addresses = null; }
    if (client.destroyed) return;
    if (!addresses || !addresses.length) { say('could not look up ' + oneLine(name, 120)); client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return; }
    const address = addresses.find(isPublic);
    if (!address) { refuse(client, name, 'no public address'); return; }
    const to = connect(t.port, address, t.host);
    to.on('error', () => { if (client.writable) client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); to.destroy(); });
    to.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head && head.length) to.write(head);
      to.pipe(client);
      client.pipe(to);
    });
    client.on('close', () => to.destroy());
    to.on('close', () => client.destroy());
  });
  return server;
}

if (import.meta.main) {
  const mode = process.env.EGRESS_MODE || 'enforce';
  if (!['log', 'enforce'].includes(mode)) { console.error('EGRESS_MODE is log or enforce, not ' + oneLine(mode, 40) + '.'); process.exit(1); }
  const hosts = loadHosts(process.env);
  const write = process.env.EGRESS_LOG ? fileLog(process.env.EGRESS_LOG, LOG_MAX) : null;
  const port = Number(process.env.EGRESS_PORT) || 3128;
  createProxy({ hosts, enforce: mode === 'enforce', write }).listen(port, '0.0.0.0', () => console.log('Egress: ' + mode + ' mode, port ' + port + ', ' + hosts.size + ' hosts allowed: ' + [...hosts].join(', ') + '.'));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}

export { createProxy, loadHosts, target, fileLog, isPublic };
