// Whether a request comes from the room page or a session on this computer. A route that changes the room
// or shows a session answers only those: localOnly(req, port) is null for them, and says why for anyone else.
// A request through a Cloudflare tunnel passes only when Cloudflare Access names the owner (relay/cf-access.ts).
// It imports no relay file that loads the room, so any module can use it while it loads.
import * as cf from './cf-access.ts';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const LOCAL_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function localOnly(req, port) {
  const site = req.headers['sec-fetch-site'];
  if (!LOCAL_ADDRS.has(req.socket.remoteAddress)) return 'The terminal only answers this computer.';
  if (cf.ownerHere(req)) return site && site !== 'same-origin' && site !== 'none' ? 'The terminal only answers the room page served by this relay.' : null;
  if (cf.CF_HEADERS.some((h) => req.headers[h] !== undefined)) return 'The terminal does not answer through a tunnel.';
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  if (!LOCAL_HOSTS.has(host)) return 'The terminal only answers http://localhost:' + port + ', not ' + host + '.';
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    let o; try { o = new URL(origin); } catch (e) { return 'Bad Origin.'; }
    if (o.protocol !== 'http:' || !LOCAL_HOSTS.has(o.hostname) || String(o.port || 80) !== String(port)) return 'The terminal only answers the room page served by this relay.';
  }
  if (site && site !== 'same-origin' && site !== 'none') return 'The terminal only answers the room page served by this relay.';
  return null;
}

export { localOnly, LOCAL_HOSTS, LOCAL_ADDRS };
