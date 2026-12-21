// The page's stream events wait for the page's scripts (1809). shared/relay.js opens the stream before the scripts that listen
// (office/tickets.js loads after it, behind the xterm scripts), so a tickets event that came in between was lost, and a Board
// that could not be read never said so in #board-status. The events now go out in order once the page has loaded.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';
import vm from 'vm';

const source = fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'shared', 'relay.js'), 'utf8');

function load(readyState) {
  const handlers: Record<string, any> = {}, loaded = [], sent = [];
  class RelayStream {
    constructor() { }
    addEventListener(name, fn) { handlers[name] = fn; }
  }
  const sandbox = {
    URLSearchParams,
    location: { search: '?channel=t', origin: 'http://127.0.0.1:41054' },
    document: { readyState, getElementById: () => null, addEventListener: (name, fn) => { if (name === 'DOMContentLoaded') loaded.push(fn); }, hidden: false },
    window: { run: { events: () => [], on() {}, do: async () => ({ ok: true }) }, RelayStream, dispatchEvent: (e) => sent.push(e.name + ' ' + JSON.stringify(e.detail)) },
    CustomEvent: class { name; detail; constructor(n, o) { this.name = n; this.detail = o.detail; } },
    fetch: async () => ({ status: 200 }),
    setInterval: () => 0,
    encodeURIComponent
  };
  vm.runInNewContext(source, sandbox);
  return { handlers, loaded, sent, document: sandbox.document };
}

test('events that come in while the page still loads wait for it, in order, and later ones go at once', () => {
  const page = load('loading');
  page.handlers.hello({ data: '{"tickets":true}' });
  page.handlers.tickets({ data: '{"ok":false,"message":"no"}' });
  assert.deepStrictEqual(page.sent, [], 'nothing goes out before the page has loaded');
  page.document.readyState = 'interactive'; for (const fn of page.loaded) fn();
  assert.deepStrictEqual(page.sent, ['office:stream {"tickets":true}', 'office:tickets {"ok":false,"message":"no"}']);
  page.handlers.tickets({ data: '{"ok":true}' });
  assert.strictEqual(page.sent.length, 3);
  const done = load('complete');
  done.handlers.tickets({ data: '{"ok":true}' });
  assert.deepStrictEqual(done.sent, ['office:tickets {"ok":true}']);
});
