// The folder of the repo the room works on: RELAY_REPO, or the folder the relay runs in. The Lead and the
// standing PM start there. The manager does not: it files tickets about the room itself, so it stays in the
// relay's own root (relay/manager-seat.js).
'use strict';
const path = require('path');

module.exports = () => (process.env.RELAY_REPO ? path.resolve(process.env.RELAY_REPO) : process.cwd());
