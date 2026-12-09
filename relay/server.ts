#!/usr/bin/env bun
// The relay. Passes commands from outside callers (curl, a script,
// an agent) to a page running the world, and passes results and events back.
// Bun 1.4 or later (docs/constitution.md article 9). Started on Node, it says so and stops. A relay that an
// older supervisor on Node starts after Update runs on, and its log asks for a restart on Bun.
// This file only chooses: the supervisor, or the relay itself (relay/worker.ts), which it loads only in the
// worker, so the supervisor process never loads the relay's modules.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
if (process.env.RELAY_WORKER !== '1') {
  if (process.versions.bun) require('./supervisor.js').supervise(import.meta.filename);
  else { console.error('Building58 runs on Bun. Install Bun 1.4 or later (https://bun.sh), then start the room with bun run office, or with bun relay/server.ts.'); process.exitCode = 1; }
} else {
  await import('./worker.ts');
}
