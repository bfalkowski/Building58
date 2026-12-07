// The front of the room (compose.yaml, service front): the one container that publishes the room's port. The room
// sits on a network with no other route out, and Docker publishes no port from such a network, so this passes each
// connection on FRONT_PORT (8800) to the room's forwarder (relay/container-forward.js) at ROOM_HOST:ROOM_FORWARD_PORT
// (room:8800). It holds no token and no .env, and does nothing else. The boundary stays the host's 127.0.0.1 in compose.yaml.
'use strict';
const net = require('net');

function createFront(target) {
  return net.createServer((client) => {
    const to = net.connect(target.port, target.host);
    const end = () => { client.destroy(); to.destroy(); };
    client.on('error', end); to.on('error', end);
    client.on('close', end); to.on('close', end);
    client.pipe(to).pipe(client);
  });
}

if (require.main === module) {
  const port = Number(process.env.FRONT_PORT) || 8800;
  const target = { host: process.env.ROOM_HOST || 'room', port: Number(process.env.ROOM_FORWARD_PORT) || 8800 };
  createFront(target).listen(port, '0.0.0.0', () => console.log('Front: port ' + port + ' passes to ' + target.host + ':' + target.port + '.'));
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => process.exit(0));
}

module.exports = { createFront };
