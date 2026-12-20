// The mechanic's switch (relay/config.ts): on in a new room, off where the person turned it off, and the old key read once (ticket 1828).
// A room that saved the old key under its earlier name keeps that value under mechanic, and the old key is gone from the settings file.
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import * as H from './helpers.ts';

const write = (home, settings) => { const f = path.join(home, '.office-world', 'settings.json'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(settings)); };

test('the mechanic is on in a new room and off where the person turned it off, and the old doctor key carries its value over', async () => {
  const cases: [Record<string, boolean>, boolean][] = [[{}, true], [{ mechanic: false }, false], [{ mechanic: true }, true], [{ doctor: false }, false], [{ doctor: true }, true], [{ doctor: false, mechanic: true }, true]];
  for (const [settings, want] of cases) {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-mechanic-')));
    write(home, settings);
    const R = await H.relay({}, home, { mechanic: true });
    try {
      const all = (await R.call('GET', '/settings')).body.settings;
      assert.strictEqual(all.find((s) => s.name === 'mechanic').value, want, JSON.stringify(settings));
      assert.ok(!all.some((s) => s.name === 'doctor'), 'the old switch is gone');
      assert.strictEqual(all.find((s) => s.name === 'mechanic').label, 'Let the mechanic clear known jams');
    } finally { await R.stop(); }
    const kept = JSON.parse(fs.readFileSync(path.join(home, '.office-world', 'settings.json'), 'utf8'));
    if ('doctor' in settings) assert.ok(!('doctor' in kept), 'the old key is dropped from the file');
  }
});
