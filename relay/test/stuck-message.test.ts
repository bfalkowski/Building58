// A saved message that cannot go in because the session's screen shows no prompt, on a real relay with the fake
// claude: Needs you names it, and the relay makes the session draw its screen again, so the message goes in.
// FAKE_CLAUDE_NO_PROMPT stands in for a session the relay took back after a restart with only status-line
// output kept: it draws its prompt only when its terminal is resized, as an idle Claude Code does.
// When the relay asks for a redraw is decided in relay/delivery.ts and tested in delivery-redraw.test.ts. This test waits
// for the relay's settled event that it asked, then for what the fake claude shows. Each check has a relay of its own: the
// item that Needs you shows lasts only until the redraw, so a slow computer that reads it late must not see the redraw first.
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until } from './helpers.ts';

const POINTER = /GOT\[[^\]a-z]{0,8}The room chat board has/;

async function stuck(t, redrawAfter) {
  const R = await relay({ FAKE_CLAUDE_NO_PROMPT: '1', RELAY_UNDELIVERED_MS: '1000', RELAY_REDRAW_AFTER_MS: redrawAfter });
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const s = await R.start({ cwd: repo });
  const who = (await R.call('GET', '/terminals')).body.terminals.find((x) => x.id === s.id).who;
  const undelivered = async () => (await R.call('GET', '/needs-you')).body.items.filter((i) => i.kind === 'undelivered');
  await until(async () => (await R.screen(s.id)).includes('fake claude'), 'the session to start');
  const r = await R.call('POST', '/chat/office', { text: '@' + who + ' have a look' });
  assert.strictEqual(r.body.post.mention, who);
  return { R, s, who, undelivered };
}

test('Needs you names a saved message for a session with no prompt on its screen, with the reason the relay has', async (t) => {
  const { s, who, undelivered } = await stuck(t, '3600000');
  const item = await until(async () => (await undelivered()).find((i) => /no prompt/.test(i.line)), 'an undelivered item, once the screen settles');
  assert.strictEqual(item.terminal, s.id);
  assert.deepStrictEqual(item.link, { terminal: s.id });
  assert.match(item.line, new RegExp('^Open the session of ' + who + ': a message from the relay has waited 1 minute for it and is not typed in, because its screen shows no prompt\\.$'));
});

test('the relay makes a session with no prompt on its screen draw it again, and the saved message goes in', async (t) => {
  const { R, s, undelivered } = await stuck(t, '3000');
  await R.settled('redraw:' + s.id);
  await until(async () => POINTER.test(await R.screen(s.id)), 'the message typed in');
  await until(async () => ((await R.screen(s.id)).match(/REDRAWN/g) || []).length >= 2, 'the second resize to draw');
  assert.strictEqual(((await R.screen(s.id)).match(/REDRAWN/g) || []).length, 2, 'one column wider, then back: two resizes, once');
  assert.deepStrictEqual(await undelivered(), [], 'the item goes once the message is in');
});
