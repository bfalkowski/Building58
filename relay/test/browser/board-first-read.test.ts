// The Board's first read fails (1390, 1509): with the GitHub store and a gh that answers with an error, the relay cannot build its
// first Board, and the page says so in #board-status, in words with what to do, and not an empty Board under Loading. The line goes
// when the next Board arrives. The store is the fake gh of relay/test/fake-github.ts.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { makeRepo, ROOT } from '../helpers.ts';
const { office, pageTest } = await import('./page.ts');

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'office-test-')));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
const repo = makeRepo(home);
const issue = { number: 1, id: 9001, title: 'Ticket 1', body: null, state: 'open', state_reason: null, labels: ['office:ready'], blockedBy: [], created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', comments: 0 };
fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ 'o/r': { next: 2, issues: [issue], labels: ['office:ready'] } }));
fs.writeFileSync(path.join(dir, 'fail.json'), JSON.stringify({ fail: 'Bad credentials', status: 401 }));

let o;
test.before(async () => {
  o = await office({ home, env: { RELAY_TICKET_STORE: path.join(ROOT, 'relay', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', RELAY_TICKET_FOLDER: repo, RELAY_TICKET_CACHE_MS: '0', FAKE_GITHUB_DIR: dir, GH_CMD: path.join(import.meta.dirname, '..', 'fake-github.ts') } });
});
test.after(async () => { if (o) await o.stop(); fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); });
const get = () => o;

pageTest('a Board that cannot be read says so in #board-status, and the line goes with the next Board that works', get, async (p) => {
  await p.open();
  const fold = p.page.locator('#board > header h2 .fold');
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  const status = p.page.locator('#board-status');
  await status.filter({ hasText: /The relay could not read the tickets: .*Bad credentials/ }).waitFor();
  assert.match(await status.innerText(), /tries again each second/);
  assert.strictEqual(await p.page.locator('#board-cols [data-col] li').count(), 0, 'no ticket is drawn');
  fs.rmSync(path.join(dir, 'fail.json'));
  await p.page.locator('#board-cols [data-col="ready"] li', { hasText: 'Ticket 1' }).waitFor();
  await status.waitFor({ state: 'hidden' });
});
