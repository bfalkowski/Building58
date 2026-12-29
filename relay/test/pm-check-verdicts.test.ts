// 1457: each answer the PM gives to a check is kept as a verdict for the PM card on Metrics (relay/metrics.ts notePm).
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';

process.env.RELAY_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-check-verdicts-'));
const pmCheck = require('../pm-check.ts');

const ZERO = { checked: 0, held: 0, closed: 0, merged: 0, moved: 0 };
function run(answers) {
  const got = [];
  pmCheck.onVerdict((v) => got.push(v));
  for (const [answer, did] of answers) pmCheck.answered('room', '7', { answer, of: '8', why: 'because' }, did);
  pmCheck.onVerdict();
  return got;
}

test('each answer counts as one check, and what the relay did with it is counted next to it', () => {
  assert.deepStrictEqual(run([
    ['start', 'advised'],
    ['not-needed', 'carried out'],
    ['duplicate', 'carried out'],
    ['part-of', 'proposed'],
    ['later', 'blocked'],
    ['first', 'advised'],
    ['not-needed', 'advised']
  ]), [
    { ...ZERO, checked: 1 },
    { ...ZERO, checked: 1, closed: 1 },
    { ...ZERO, checked: 1, merged: 1 },
    { ...ZERO, checked: 1, held: 1 },
    { ...ZERO, checked: 1, held: 1 },
    { ...ZERO, checked: 1, moved: 1 },
    { ...ZERO, checked: 1 }
  ]);
});
