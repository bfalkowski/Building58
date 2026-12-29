// The weekly security scan's workflow (ticket 1453): when it runs, what it may do, and that it runs each check.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('the workflow runs weekly and by hand only, reads the repo only, and runs each check', () => {
  const text = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'security.yml'), 'utf8');
  const doc = (globalThis as any).Bun.YAML.parse(text);
  assert.deepStrictEqual(Object.keys(doc.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.match(doc.on.schedule[0].cron, /^\d+ \d+ \* \* 1$/);
  assert.deepStrictEqual(doc.permissions, { contents: 'read' });
  const runs = Object.values<any>(doc.jobs).flatMap((j) => j.steps.map((s: any) => s.run)).filter(Boolean).join('\n');
  for (const c of ['check-secrets.js --all', 'check-secrets.js --history', 'security-scan.ts workflows', 'security-scan.ts image']) assert.ok(runs.includes(c), c);
  const checkout = Object.values<any>(doc.jobs).find((j) => j.steps.some((s: any) => s.run?.includes('--history')));
  assert.strictEqual(checkout.steps[0].with['fetch-depth'], 0, 'the history scan needs the whole history');
  assert.ok(!fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8').includes('security-scan'), 'it is not in the required pipeline');
});
