// The container's first process after tini (docker/start.sh). Docker delivers each connection from its
// own network address, and the relay's local-only check refuses those. So the relay listens on
// 127.0.0.1 inside the container, and this passes each connection on FORWARD_PORT to it from 127.0.0.1.
// The boundary is then the port compose.yaml publishes, on the host's 127.0.0.1 only
//.
//
// It starts the relay as its child and ends with it, so the container stops when either one stops.
// With GITHUB_APP_ID, it makes a new GitHub App token every 10 minutes (relay/github-app.ts). Each lasts one
// hour, so a renewal that fails, or a timer held up, still leaves a token that works. A failed renewal is
// tried again a minute later. If only the Dev and reviewer tokens (relay/gh-roles.ts) fail, the relay's own token stands and only those are tried again. Each renewal says in the log when its token runs out. GITHUB_APP_RENEW_MS
// sets the time between renewals, for tests. With EGRESS_LOG, the egress proxy's log file (relay/egress-proxy.ts),
// it prints each line the proxy adds, so each host it refuses, or would refuse in log mode, shows in the relay's log.
import net from 'net';
import path from 'path';
import { spawn } from 'child_process';
import * as githubAppModule from './github-app.ts';
import * as egressTailModule from './egress-tail.ts';

const RELAY_PORT = Number(process.env.PORT || 8787);
const FORWARD_PORT = Number(process.env.FORWARD_PORT || 8800);

const relay = spawn(process.execPath, [path.join(import.meta.dirname, 'server.ts')], { stdio: 'inherit' });
let failed = false;
relay.on('exit', (code, signal) => process.exit(failed ? 1 : code === null ? (signal === 'SIGTERM' ? 0 : 1) : code));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => relay.kill(sig));

if (process.env.GITHUB_APP_ID) {
  const EVERY = Number(process.env.GITHUB_APP_RENEW_MS) > 0 ? Number(process.env.GITHUB_APP_RENEW_MS) : 10 * 60 * 1000, AGAIN = Math.min(EVERY, 60 * 1000);
  let next = null;
  const renew = (only?) => {
    clearTimeout(next);
    githubAppModule.signIn(process.env, only).then(
      (r) => {
        if (only !== 'roles') console.log('GitHub: a new App token for ' + r.login + ', good until ' + r.expiresAt + '.');
        if (r.roleErrors.length) {
          console.error('GitHub: Dev and reviewer tokens could not be made, so it tries them again in a minute: ' + r.roleErrors.join('; '));
          next = setTimeout(() => renew('roles'), AGAIN);
        } else next = setTimeout(renew, EVERY);
        next.unref();
      },
      (e) => { console.error('GitHub: the App could not make a new token, so it tries again in a minute: ' + e.message); next = setTimeout(renew, AGAIN); next.unref(); });
  };
  next = setTimeout(renew, EVERY);
  next.unref();
}

if (process.env.EGRESS_LOG) egressTailModule.follow(process.env.EGRESS_LOG, (line) => console.log(line));

const server = net.createServer((client) => {
  const to = net.connect(RELAY_PORT, '127.0.0.1');
  const end = () => { client.destroy(); to.destroy(); };
  client.on('error', end); to.on('error', end);
  client.on('close', end); to.on('close', end);
  client.pipe(to).pipe(client);
});
server.on('error', (e: any) => { console.error('The forwarder cannot listen on port ' + FORWARD_PORT + ': ' + e.message); failed = true; relay.kill('SIGTERM'); });
server.listen(FORWARD_PORT, '0.0.0.0', () => console.log('Forwarding port ' + FORWARD_PORT + ' in the container to the relay on 127.0.0.1:' + RELAY_PORT + '.'));
