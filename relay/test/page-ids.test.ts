// shared/page-ids.d.ts names each id in the room's pages with its element's type (relay/page-ids.ts), so the
// type check knows byId('ticket-title') is an input. It must match the pages as they are now.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import { build, idsIn, OUT } from '../page-ids.ts';

test('shared/page-ids.d.ts matches the ids in the pages: run bun relay/page-ids.ts when they change', () => {
  assert.strictEqual(fs.readFileSync(OUT, 'utf8'), build());
});

test('an id is read with its tag, and nothing else counts as an id', () => {
  assert.deepStrictEqual(idsIn('<input type="text" id="ticket-title" maxlength="80">'), [['ticket-title', 'input']]);
  assert.deepStrictEqual(idsIn('<div class="row"><select id="pick"></select></div>'), [['pick', 'select']]);
  assert.deepStrictEqual(idsIn('<label for="pick">Pick</label><div data-id="x"></div>'), [], 'for= and data-id= are not ids');
  assert.match(build(), /"ticket-title": HTMLElementTagNameMap\['input'\];/);
});
