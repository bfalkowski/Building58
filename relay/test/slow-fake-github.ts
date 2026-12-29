#!/usr/bin/env bun
// Stands in for `gh api` like fake-github.ts, but a call for an issue's comments or blockers takes SLOW_GH_MS
// first (and, with SLOW_GH_PATCH set, so does a PATCH of an issue), and logs when it starts and ends in SLOW_GH_LOG, so a test can see how many were in flight at once.
import fs from 'fs';

const route = process.argv.slice(2).find((a) => a.startsWith('/')) || '';
const patch = process.env.SLOW_GH_PATCH && process.argv.includes('PATCH') && /\/issues\/\d+$/.test(route);
if (patch || /\/issues\/\d+\/(comments|dependencies)/.test(route)) {
  fs.appendFileSync(process.env.SLOW_GH_LOG, 'start\n');
  await new Promise((done) => setTimeout(done, Number(process.env.SLOW_GH_MS) || 150));
  fs.appendFileSync(process.env.SLOW_GH_LOG, 'end\n');
}
await import('./fake-github.ts');
