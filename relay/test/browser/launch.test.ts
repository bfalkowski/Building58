// The setup check for the browser tests: Chromium starts here and opens a page. In the room's container it
// fails with the cause when the image lacks a library or the browser, so a Dev sees that and not a closed
// target in some other file. Outside the container, install the browser with bun x playwright-core install chromium.
import test from 'node:test';
import assert from 'node:assert';
import { chromium } from 'playwright-core';

test('Chromium starts and runs a script in a page', async () => {
  let browser;
  try {
    browser = await chromium.launch({ args: ['--disable-webgl', '--disable-3d-apis'] });
  } catch (e) {
    assert.fail('Chromium cannot start here. In the room\'s container, the image is missing a library or the browser (Dockerfile). Elsewhere run bun x playwright-core install --with-deps chromium. ' + (e && e.message));
  }
  try {
    const page = await browser.newPage();
    assert.strictEqual(await page.evaluate(() => 1 + 1), 2);
  } finally { await browser.close(); }
});
