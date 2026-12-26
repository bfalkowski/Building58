// The image can run the browser tests (relay/test/browser/): the Dockerfile installs the libraries and fonts
// Chromium needs and the headless shell at the playwright-core version of package.json, in
// PLAYWRIGHT_BROWSERS_PATH, which the sessions' user can read. A pin that drifts, or a library dropped, would
// leave every Dev unable to reproduce a browser flake, so this fails first.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import { ROOT } from './helpers.ts';

const docker = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('the image pins the browser to the playwright-core version in package.json', () => {
  const pin = (docker.match(/^ARG PLAYWRIGHT_VERSION=(\S+)$/m) || [])[1];
  assert.strictEqual(pin, pkg.devDependencies['playwright-core'], 'move ARG PLAYWRIGHT_VERSION in the Dockerfile with playwright-core');
  assert.match(docker, /bun x playwright-core@\$\{PLAYWRIGHT_VERSION\} install --only-shell chromium/);
});

test('the image installs the libraries and a font Chromium needs, and keeps the browser readable by every user', () => {
  const apt = docker.split('\n').join(' ').replace(/\\\s+/g, ' ');
  for (const lib of ['libnss3', 'libglib2.0-0', 'libgbm1', 'libasound2', 'libatk-bridge2.0-0', 'libxkbcommon0', 'fontconfig', 'fonts-liberation']) {
    assert.match(apt, new RegExp('apt-get install [^&]*\\b' + lib.replace(/\./g, '\\.') + '\\b'), lib + ' is missing from the image');
  }
  assert.match(docker, /^ENV PLAYWRIGHT_BROWSERS_PATH=\/opt\/ms-playwright$/m);
  assert.match(docker, /chmod -R a\+rX \/opt\/ms-playwright/);
});
