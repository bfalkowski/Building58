// The egress proxy: the room's only way out (compose.yaml). The room is on a network with no other route, and its
// tools read HTTPS_PROXY (the relay's own Node requests too, with NODE_USE_ENV_PROXY). It tunnels
// a CONNECT to a host on the list in relay/egress-hosts.json, port 443 only, plus the host of RELAY_ACCESS_TEAM
// in remote mode. It answers any other request with 405, since sessions need only HTTPS.
//
// EGRESS_MODE is log (the default) or enforce. In log mode a host not on the list is still tunneled, and
// its first connection is logged as "would refuse", so the person can read which hosts the room really
// uses before enforcing. In enforce mode it answers 403 and logs each refusal.
//
// Each line goes to stdout and, with EGRESS_LOG set, is appended to that file. The room's
// forwarder (relay/container-forward.js) follows the file and prints its lines in the relay's log
// (relay/egress-tail.ts). Past EGRESS_LOG_MAX bytes (1 MiB) the file is moved to <file>.1 and a new one starts.
// EGRESS_PORT sets the port (3128). The list is read once at start, so a change to it needs a new image.
// The one list is relay/egress-hosts.json: to allow a host, add its name there and rebuild (docker compose up -d --build).
'use strict';
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { oneLine } = require('./clean.js');

const LIST = path.join(__dirname, 'egress-hosts.json');
const PORT_ALLOWED = 443;
const LOG_MAX = Number(process.env.EGRESS_LOG_MAX) > 0 ? Number(process.env.EGRESS_LOG_MAX) : 1024 * 1024;

const hostOf = (v) => String(v || '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');

function loadHosts(env, file) {
  const list = JSON.parse(fs.readFileSync(file || LIST, 'utf8'));
  if (!Array.isArray(list) || !list.every((h) => typeof h === 'string' && /^[a-z0-9.-]+$/.test(h))) throw new Error('The list of hosts must be a JSON array of host names.');
  const team = hostOf(env && env.RELAY_ACCESS_TEAM);
  return new Set(list.concat(/^[a-z0-9.-]+$/.test(team) ? [team] : []));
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
  const hosts = options.hosts, enforce = !!options.enforce, connect = options.connect || ((port, host) => net.connect(port, host));
  const seen = new Set();
  const say = (text) => {
    const line = new Date().toISOString().slice(11, 19) + ' Egress: ' + text;
    console.log(line);
    if (options.write) options.write(line);
  };
  const server = http.createServer((req, res) => {
    res.writeHead(405, { Allow: 'CONNECT' });
    res.end('Only CONNECT to an allowed host is answered here.\n');
  });
  server.on('connect', (req, client, head) => {
    const t = target(req.url);
    const name = t ? t.host + ':' + t.port : oneLine(req.url, 80);
    const allowed = !!t && t.port === PORT_ALLOWED && hosts.has(t.host);
    if (!allowed && (enforce || !seen.has(name))) say((enforce ? 'refused ' : 'would refuse ') + oneLine(name, 120));
    seen.add(name);
    client.on('error', () => client.destroy());
    if (!t || (!allowed && enforce)) {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      return;
    }
    const to = connect(t.port, t.host);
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

if (require.main === module) {
  const mode = process.env.EGRESS_MODE || 'log';
  if (!['log', 'enforce'].includes(mode)) { console.error('EGRESS_MODE is log or enforce, not ' + oneLine(mode, 40) + '.'); process.exit(1); }
  const hosts = loadHosts(process.env);
  const write = process.env.EGRESS_LOG ? fileLog(process.env.EGRESS_LOG, LOG_MAX) : null;
  const port = Number(process.env.EGRESS_PORT) || 3128;
  createProxy({ hosts, enforce: mode === 'enforce', write }).listen(port, '0.0.0.0', () => console.log('Egress: ' + mode + ' mode, port ' + port + ', ' + hosts.size + ' hosts allowed: ' + [...hosts].join(', ') + '.'));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}

module.exports = { createProxy, loadHosts, target, fileLog };
