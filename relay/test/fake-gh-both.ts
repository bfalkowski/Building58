#!/usr/bin/env bun
// Stands in for gh when the relay keeps tickets on GitHub and also runs gh for a PR: `gh api` goes to
// fake-github.ts (state in FAKE_GITHUB_DIR) and every other call goes to fake-gh.ts (state in FAKE_GH_DIR).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { spawnSync } = require('child_process');
const path = require('path');

const which = process.argv[2] === 'api' ? 'fake-github.ts' : 'fake-gh.ts';
const r = spawnSync(process.execPath, [path.join(import.meta.dirname, which), ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(r.status === null ? 1 : r.status);
