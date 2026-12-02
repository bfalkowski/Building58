// The Pause's pure parts (relay/pause-plan.js): a time a person types, and the reset time in Claude Code's
// usage-limit message.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const plan = require('../pause-plan.js');

const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime();
const now = at(2026, 12, 1, 14, 30);

test('until takes a clock time, the next one that comes, or a full ISO time', () => {
  assert.strictEqual(plan.untilOf('18:00', now).at, at(2026, 12, 1, 18, 0));
  assert.strictEqual(plan.untilOf('6pm', now).at, at(2026, 12, 1, 18, 0));
  assert.strictEqual(plan.untilOf('9:15', now).at, at(2026, 12, 2, 9, 15), 'a time already past today is tomorrow');
  assert.strictEqual(plan.untilOf('2026-12-01T20:00:00Z', now).at, Date.parse('2026-12-01T20:00:00Z'));
  for (const bad of ['', 'soon', '25:00', '13pm', '2026-12-01T10:00:00Z', '2027-12-01T10:00:00Z', null, {}]) assert.ok(plan.untilOf(bad, now).error, JSON.stringify(bad));
});

test('the usage-limit message gives its reset time', () => {
  assert.strictEqual(plan.usageLimit('5-hour limit reached ∙ resets 6pm', now).at, at(2026, 12, 1, 18, 0));
  assert.strictEqual(plan.usageLimit('Claude usage limit reached. Your limit will reset at 11am (Europe/Berlin).', Date.UTC(2026, 11, 1, 14, 30)).at, Date.UTC(2026, 11, 2, 10, 0));
  assert.strictEqual(plan.usageLimit('Weekly limit reached ∙ resets Dec 5, 10am', now).at, at(2026, 12, 5, 10, 0));
  assert.strictEqual(plan.usageLimit('5-hour limit reached ∙ resets 3:30pm', now).at, at(2026, 12, 1, 15, 30));
  const epoch = Math.floor(at(2026, 12, 1, 19, 0) / 1000);
  assert.strictEqual(plan.usageLimit('Claude AI usage limit reached|' + epoch, now).at, epoch * 1000);
});

test('other text, and a reset time far away or in the past, give nothing', () => {
  for (const text of ['the doc says Weekly limit reached ∙ resets Dec 5, 10am', '     1→ 5-hour limit reached ∙ resets 6pm',  'All checks have passed, resets 3pm', 'You have a 5 hour limit on this task', 'Weekly limit reached ∙ resets Feb 5, 10am', 'Claude AI usage limit reached|1000000000']) assert.strictEqual(plan.usageLimit(text, now), null, text);
});

test('when says the time, and the date when it is not today', () => {
  assert.strictEqual(plan.when(at(2026, 12, 1, 9, 5), now), '09:05');
  assert.strictEqual(plan.when(at(2026, 12, 2, 9, 5), now), '2026-12-02 09:05');
});

test('the usage-limit messages captured in this room give their reset time, in the zone in brackets', () => {
  const utc = Date.UTC(2026, 11, 1, 12, 0);
  assert.strictEqual(plan.usageLimit("You've hit your 5-hour limit · resets 7:10pm (UTC)", utc).at, Date.UTC(2026, 11, 1, 19, 10));
  assert.strictEqual(plan.usageLimit("You've hit your weekly limit · resets 4am (UTC)", utc).at, Date.UTC(2026, 11, 2, 4, 0));
  assert.strictEqual(plan.usageLimit('Usage limit reached · set to continue automatically at 7:10pm', now).at, at(2026, 12, 1, 19, 10));
  assert.strictEqual(plan.usageLimit('5-hour limit reached ∙ resets 11pm (Europe/Berlin)', utc).at, Date.UTC(2026, 11, 1, 22, 0));
  assert.strictEqual(plan.usageLimit('Weekly limit reached ∙ resets Dec 5, 10am (America/New_York)', utc).at, Date.UTC(2026, 11, 5, 15, 0));
  assert.strictEqual(plan.usageLimit('5-hour limit reached ∙ resets 3pm (Not/AZone)', utc), null, 'a zone that is not one gives nothing');
});

test('a reset time in a zone with summer time is read at that date\'s offset', () => {
  const june = Date.UTC(2026, 5, 1, 12, 0);
  assert.strictEqual(plan.usageLimit('5-hour limit reached ∙ resets 11pm (Europe/Berlin)', june).at, Date.UTC(2026, 5, 1, 21, 0));
});
