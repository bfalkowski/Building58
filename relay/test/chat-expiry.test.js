// Which archived ticket chat channels are old enough to delete (relay/chat-expiry.js), with a clock the test controls.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { expired, DAY_MS } = require('../chat-expiry.js');

const NOW = Date.parse('2026-12-02T08:00:00Z');
const archivedAgo = (days) => ({ at: new Date(NOW - days * DAY_MS).toISOString(), why: 'x' });
const room = (name, kind, archived) => ({ name, kind, archived });
const names = (rooms, days) => expired(rooms, NOW, days).map((r) => r.name);

test('a ticket channel archived longer ago than the setting is due', () => {
  assert.deepStrictEqual(names([room('T-1', 'ticket', archivedAgo(8)), room('T-2', 'ticket', archivedAgo(7))], 7), ['T-1', 'T-2']);
});
test('a channel archived more recently is not due', () => {
  assert.deepStrictEqual(names([room('T-1', 'ticket', archivedAgo(6.9))], 7), []);
});
test('an open ticket channel, #office, a failure channel and a fun channel are never due', () => {
  const rooms = [room('T-1', 'ticket', null), room('office', 'office', archivedAgo(99)), room('failure-x', 'failure', archivedAgo(99)), room('random', 'fun', archivedAgo(99))];
  assert.deepStrictEqual(names(rooms, 7), []);
});
test('with the setting at 0 nothing is due', () => {
  assert.deepStrictEqual(names([room('T-1', 'ticket', archivedAgo(999))], 0), []);
});
test('an archive time that cannot be read is not due', () => {
  assert.deepStrictEqual(names([room('T-1', 'ticket', { at: 'nonsense', why: 'x' })], 7), []);
});
test('a channel that was reopened and archived again counts from its new archive time', () => {
  const r = room('T-1', 'ticket', archivedAgo(30));
  assert.deepStrictEqual(names([r], 7), ['T-1']);
  r.archived = archivedAgo(0);
  assert.deepStrictEqual(names([r], 7), []);
  r.archived = null;
  assert.deepStrictEqual(names([r], 7), []);
});
