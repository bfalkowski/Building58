// Which program runs the relay: Node, or Bun as a choice beside it (docs/constitution.md article 9).
// The supervisor (relay/supervisor.js) asks relayCommand(env) once, when it starts, and starts every relay it
// runs with the answer, so a restart through Update keeps the same runtime:
//   RELAY_RUNTIME=bun     the relay runs on Bun: RELAY_BUN when it names a program, else bun on PATH
//   unset, or node        the relay runs on Node
// Bun that cannot be found, or a RELAY_RUNTIME that is neither, starts the relay on Node, and note says why. The
// way back to Node is to unset RELAY_RUNTIME and start the room again, with no other change.
// nodeBin(env) is the Node to use for what stays on Node whatever runs the relay: the session host, which
// outlives a relay's restart, a world's game (the worlds' scripts are out of this choice), and tsc. On Node that
// is process.execPath. On Bun it is RELAY_NODE, which the supervisor sets to its own Node, else node on PATH.
// name() says what runs this process, such as "Node 24.3.0" or "Bun 1.4.4".
// Bun's fetch uses HTTPS_PROXY by itself, as Node's does with NODE_USE_ENV_PROXY, so the relay's requests reach
// the egress proxy on either runtime. Bun's node:https does not, so the relay makes its requests to other
// hosts with fetch only (relay/test/runtime.test.js).
'use strict';
const fs = require('fs');
const path = require('path');

const runnable = (file) => { try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch (e) { return false; } };

function onPath(name, env) {
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (dir && runnable(path.join(dir, name))) return path.join(dir, name);
  }
  return null;
}

function nodeBin(env) {
  if (!process.versions.bun) return process.execPath;
  if (env.RELAY_NODE && runnable(env.RELAY_NODE)) return env.RELAY_NODE;
  return onPath('node', env) || 'node';
}

function relayCommand(env) {
  const wanted = String(env.RELAY_RUNTIME || 'node').trim().toLowerCase();
  const node = { runtime: 'node', bin: nodeBin(env), note: null };
  if (wanted === 'node' || wanted === '') return node;
  if (wanted !== 'bun') return Object.assign(node, { note: 'RELAY_RUNTIME is node or bun, so the relay runs on Node.' });
  const bin = env.RELAY_BUN ? (runnable(env.RELAY_BUN) ? env.RELAY_BUN : null) : onPath('bun', env);
  if (!bin) return Object.assign(node, { note: 'RELAY_RUNTIME=bun, but ' + (env.RELAY_BUN ? 'RELAY_BUN names no program' : 'bun is not on PATH') + ', so the relay runs on Node.' });
  return { runtime: 'bun', bin, note: null };
}

const name = () => (process.versions.bun ? 'Bun ' + process.versions.bun : 'Node ' + process.versions.node);

module.exports = { relayCommand, nodeBin, name };
