#!/usr/bin/env bun
// Starts a relay for one world, on that world's own port, with its own key:
//
//   RELAY_KEY=a-key-for-this-world bun run world -- <folder>
//
// <folder> is a world's folder, with a world.json (relay/server.ts). The relay serves that world
// alone, so another world's restart, crash or key does not touch it. PORT overrides the world's port.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const dir = process.argv[2];
if (!dir || dir.startsWith('-')) { console.error('Name a world\'s folder, for example: RELAY_KEY=pick-a-key bun run world -- <folder>'); process.exit(1); }
import fs from 'fs';
import path from 'path';
process.env.RELAY_WORLD = dir;
if (!process.env.PORT) { try { const w = JSON.parse(fs.readFileSync(path.join(process.env.RELAY_ROOT || path.join(import.meta.dirname, '..'), dir.replace(/\/+$/, ''), 'world.json'), 'utf8')); if (Number(w.port)) process.env.PORT = String(w.port); } catch { /* the relay says what is wrong */ } }
process.argv.splice(2, 1);
require('./server.ts');
