// A relay start that the relay folded into the last start post shows on the page without a reload: the page
// drops the old line and shows the new one (office/chat.js), in a browser (relay/test/browser/page.ts), with WebGL off.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import test from 'node:test';
import assert from 'node:assert';
const { office, pageTest, errorsBut } = require('./page.ts');

let o;
test.before(async () => { o = await office({}); });
test.after(() => o && o.stop());

pageTest('an updated start post replaces its old line on the page with no reload', () => o, async (p) => {
  const room = { name: 'office', kind: 'office', about: 'the relay\'s news', archived: null, createdAt: '2026-12-02T09:00:00.000Z', posts: 1, last: 1, lastAt: null };
  const post = (n, text, replaces?) => Object.assign({ n, at: '2026-12-02T10:42:00.000Z', from: 'office', by: 'relay', text }, replaces ? { replaces } : {});
  let served = [post(1, 'The relay started.')];
  await p.context.route(/\/chat(\/office)?(\?.*)?$/, (route) => {
    const u = new URL(route.request().url());
    const body = u.pathname.endsWith('/office')
      ? { ok: true, room, keep: 200, posts: served.filter((x) => x.n > (Number(u.searchParams.get('since')) || 0)) }
      : { ok: true, rooms: [room] };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await p.open();
  const lines = () => p.page.locator('#chat-posts li').allInnerTexts();
  await p.page.waitForFunction(() => document.getElementById('chat-posts').textContent.includes('The relay started.'));
  served = [post(2, 'The relay started (3 times since 09:10 UTC, last at 10:42 UTC).', 1)];
  await p.page.waitForFunction(() => /3 times since 09:10/.test(document.getElementById('chat-posts').textContent));
  const after = await lines();
  assert.strictEqual(after.length, 1, 'the old line is gone: ' + JSON.stringify(after));
  assert.match(after[0], /The relay started \(3 times since 09:10 UTC, last at 10:42 UTC\)\./);
  assert.deepStrictEqual(errorsBut(p, 0, ''), []);
});
