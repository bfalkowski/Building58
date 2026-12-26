// Ticket 1829: a same-commit follow-up review failed to start ("Keep the prompt to 8000 characters", PR 1757) when
// the Dev's reply was long, because the brief did not count what else the prompt carries. replyBrief keeps the
// reply whole when the prompt fits, and cuts it, with a line that says so, when it would not.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
const { writeAnswers } = require('./helpers.ts');

const PR = 'https://github.com/acme/widgets/pull/7';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'office-reply-cut-'));
process.env.GH_CMD = path.join(import.meta.dirname, 'fake-gh.ts');
process.env.FAKE_GH_DIR = dir;
process.env.RELAY_REVIEWS_FILE = path.join(dir, 'reviews.json');
const reviews = require('../reviews.ts');
const terminal = require('../terminal.ts');
const reply = (words) => writeAnswers(dir, JSON.stringify({ self: 'office-bot', api: { 'repos/acme/widgets/issues/7/comments': [{ id: 1, body: '<!-- office:dev -->\n' + words, created_at: '2026-12-20T10:00:00Z', html_url: PR + '#issuecomment-1', user: { login: 'office-bot' } }] } }));

test('a reply that fits is kept whole; one that would pass the prompt limit is cut, says so, and the prompt fits', async (t) => {
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  reply('Short reply SHORT-END.');
  const kept = await reviews.replyBrief(PR, 1500);
  assert.ok(kept.includes('SHORT-END.') && !kept.includes('was cut'), kept);
  assert.ok(kept.length + 1500 <= terminal.MAX_PROMPT);

  reply('Long reply words. '.repeat(400) + 'LONG-END');
  const others = 4000;
  const cut = await reviews.replyBrief(PR, others);
  assert.ok(cut.length + others <= terminal.MAX_PROMPT, 'fits: ' + (cut.length + others));
  assert.ok(!cut.includes('LONG-END'), 'the end of the reply is cut');
  assert.ok(cut.includes('Long reply words.'), 'the start of the reply is kept');
  assert.ok(cut.includes('The reply was cut. Read it in full with gh pr view ' + PR + ' --comments.'), cut.slice(-200));

  const none = await reviews.replyBrief(PR, 4500);
  assert.ok(none.length + 4500 <= terminal.MAX_PROMPT, 'fits with almost no room: ' + none.length);
});
