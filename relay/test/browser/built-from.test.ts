// T-774: The Board card of a started ticket in the GitHub store says which text the Dev built from. When the issue
// changed after Start it says so, and Send the change to the Dev sends it and clears the note.
import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'node:assert';
import * as H from '../helpers.ts';
import test from 'node:test';
const { makeRepo } = H;
const { office, pageTest } = await import('./page.ts');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-github-'));
const env = { RELAY_TICKET_STORE: path.join(import.meta.dirname, '..', '..', 'ticket-stores', 'github.js'), RELAY_TICKET_REPO: 't=o/r', GH_CMD: path.join(import.meta.dirname, '..', 'fake-github.ts'), FAKE_GITHUB_DIR: dir, RELAY_TICKET_CACHE_MS: '0', RELAY_TICKET_FULL_READ_MS: '0', RELAY_TICKET_KEY: 'key A' };
let o;
test.before(async () => { o = await office({ scene: false, env }); });
test.after(() => { if (o) o.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const get = () => o;

pageTest('a started card says what it was built from, then that the issue changed, and sends the change', get, async (p) => {
  const repo = makeRepo(o.R.home, 'built-from-repo');
  const a = (await o.R.call('POST', '/tickets', { title: 'Build it', repo, body: 'Build the thing.' })).body.ticket;
  const go = await o.R.call('POST', '/tickets/' + a.id + '/start', {});
  assert.strictEqual(go.status, 200, JSON.stringify(go.body));
  await p.open();
  await p.page.locator('#board > header h2 .fold').click();
  const card = p.page.locator('[data-ticket="' + a.id + '"]');
  await card.locator('.built-from', { hasText: /^Built from the issue as of / }).waitFor();
  assert.strictEqual(await card.locator('.changed-on-github').count(), 0);
  assert.strictEqual(await card.getByRole('button', { name: 'Send the change to the Dev' }).count(), 0);
  H.editFakeGitHub(dir, (state) => {
    const issue = state['o/r'].issues.find((i) => String(i.number) === String(a.id));
    issue.body = 'Build something else.' + issue.body.slice(issue.body.indexOf('\n\n<!-- office '));
  });
  const note = card.locator('.changed-on-github', { hasText: 'The issue changed after Start: the body.' });
  await note.waitFor();
  await card.getByRole('button', { name: 'Send the change to the Dev' }).click();
  await note.waitFor({ state: 'detached' });
  assert.strictEqual(await card.getByRole('button', { name: 'Send the change to the Dev' }).count(), 0);
});
