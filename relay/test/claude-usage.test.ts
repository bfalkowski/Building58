// The Claude usage line: the 5-hour and weekly limits Claude Code gives a session's status line, kept by the
// relay (relay/claude-usage.ts), served on GET /terminals/usage, and drawn by office/usage.js. The rules first,
// then the page's line, then a real relay with a fake `claude` and the real status line.
import { spawnSync } from 'child_process';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert';
import { relay, makeRepo, until, sessionToken, ROOT } from './helpers.ts';
import * as usage from '../claude-usage.ts';
import { pageScript } from '../page-script.ts';

const STATUS_LINE = path.join(ROOT, 'relay', 'status-line.ts');
const PAGE = pageScript('usage.js');
const NOW = Date.parse('2026-12-27T20:41:00Z');
const epoch = (iso) => Date.parse(iso) / 1000;
const BOTH = { rate_limits: { five_hour: { used_percentage: 38, resets_at: epoch('2026-12-27T21:00:00Z') }, seven_day: { used_percentage: 60, resets_at: epoch('2026-12-29T09:00:00Z') } } };
const limit = (input, key) => (usage.limitsOf(input) || {})[key];

test('the relay keeps the limits and says what is left', async (t) => {
  t.beforeEach(() => usage.forget());
  await t.test('both numbers: percent left and the reset time of each, and when they were read', () => {
    assert.ok(usage.note(usage.limitsOf(BOTH), NOW));
    const v = usage.view(NOW);
    assert.deepStrictEqual(v.fiveHour, { known: true, leftPercent: 62, resetsAt: '2026-12-27T21:00:00.000Z', readAt: new Date(NOW).toISOString() });
    assert.deepStrictEqual(v.sevenDay, { known: true, leftPercent: 40, resetsAt: '2026-12-29T09:00:00.000Z', readAt: new Date(NOW).toISOString() });
    assert.strictEqual(v.readAt, new Date(NOW).toISOString());
  });
  await t.test('one missing: that one is not known, the other is', () => {
    usage.note(usage.limitsOf({ rate_limits: { five_hour: BOTH.rate_limits.five_hour } }), NOW);
    const v = usage.view(NOW);
    assert.strictEqual(v.fiveHour.known, true);
    assert.deepStrictEqual(v.sevenDay, { known: false });
  });
  await t.test('nothing read: neither is known, and no time is made up', () => {
    assert.deepStrictEqual(usage.view(NOW), { fiveHour: { known: false }, sevenDay: { known: false }, readAt: null });
    assert.strictEqual(usage.limitsOf({}), null);
    assert.strictEqual(usage.limitsOf(null), null);
    assert.strictEqual(usage.limitsOf({ rate_limits: {} }), null);
    assert.strictEqual(usage.note(null, NOW), false);
  });
  await t.test('stale: a number older than 15 minutes is not known, one just inside is', () => {
    usage.note(usage.limitsOf(BOTH), NOW);
    assert.strictEqual(usage.view(NOW + usage.STALE_MS).fiveHour.known, true);
    const late = usage.view(NOW + usage.STALE_MS + 1);
    assert.deepStrictEqual(late.fiveHour, { known: false });
    assert.deepStrictEqual(late.sevenDay, { known: false });
    assert.strictEqual(late.readAt, null);
  });
  await t.test('a window whose reset time has passed is not known, and is not kept', () => {
    assert.strictEqual(usage.note({ five_hour: { used_percentage: 90, resets_at: epoch('2026-12-27T20:00:00Z') } }, NOW), false);
    usage.note(usage.limitsOf(BOTH), NOW);
    assert.strictEqual(usage.view(NOW + 60000).fiveHour.known, true);
    usage.note({ five_hour: { used_percentage: 10, resets_at: epoch('2026-12-27T20:45:00Z') } }, NOW);
    assert.strictEqual(usage.view(Date.parse('2026-12-27T20:45:00Z')).fiveHour.known, false, 'the window is over at its reset time');
  });
  await t.test('a newer number replaces an older one', () => {
    usage.note(usage.limitsOf(BOTH), NOW);
    usage.note({ five_hour: { used_percentage: 50, resets_at: epoch('2026-12-27T21:00:00Z') } }, NOW + 60000);
    assert.strictEqual(usage.view(NOW + 60000).fiveHour.leftPercent, 50);
  });
  await t.test('what is not a number is refused, and a number is held to 0 to 100', () => {
    for (const bad of [{ used_percentage: '40', resets_at: 1e9 }, { used_percentage: NaN, resets_at: 1e9 }, { used_percentage: 4, resets_at: 'x' }, { used_percentage: 4 }, null, 5]) {
      assert.strictEqual(limit({ rate_limits: { five_hour: bad } }, 'five_hour'), undefined);
    }
    assert.strictEqual(limit({ rate_limits: { five_hour: { used_percentage: 130, resets_at: 1e9 } } }, 'five_hour').used_percentage, 100);
    assert.strictEqual(limit({ rate_limits: { five_hour: { used_percentage: -3, resets_at: 1e9 } } }, 'five_hour').used_percentage, 0);
  });
  await t.test('no key and nothing else of the input is kept', () => {
    usage.note(usage.limitsOf(Object.assign({ session_id: 's', transcript_path: '/x', token: 'sk-ant-secret' }, BOTH)), NOW);
    assert.ok(!JSON.stringify(usage.view(NOW)).includes('secret'));
    assert.deepStrictEqual(Object.keys(usage.view(NOW)).sort(), ['fiveHour', 'readAt', 'sevenDay']);
  });
});

test('the page line', async (t) => {
  const view = () => usage.view(NOW);
  const fixed = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  t.beforeEach(() => usage.forget());
  await t.test('both numbers: percent left, reset time and the time read', () => {
    usage.note(usage.limitsOf(BOTH), NOW);
    const text = PAGE.line(view(), NOW);
    assert.ok(text.startsWith('Claude usage: 5-hour 62% left, resets ' + fixed('2026-12-27T21:00:00Z') + '. Week 40% left, resets '), text);
    assert.ok(text.endsWith(' Read ' + fixed(new Date(NOW).toISOString()) + '.'), text);
    assert.ok(!text.includes('not known'));
  });
  await t.test('one missing: it says not known for that one only', () => {
    usage.note(usage.limitsOf({ rate_limits: { seven_day: BOTH.rate_limits.seven_day } }), NOW);
    const text = PAGE.line(view(), NOW);
    assert.ok(text.includes('5-hour not known.') && text.includes('Week 40% left'), text);
  });
  await t.test('stale: it is not known even when the relay still sent the number', () => {
    usage.note(usage.limitsOf(BOTH), NOW);
    const held = view();
    const text = PAGE.line(held, NOW + PAGE.STALE_MS + 1);
    assert.strictEqual(text, 'Claude usage: 5-hour not known. Week not known.');
  });
  await t.test('no answer from the relay: both not known', () => {
    assert.strictEqual(PAGE.line(null, NOW), 'Claude usage: 5-hour not known. Week not known.');
    assert.strictEqual(PAGE.line({}, NOW), 'Claude usage: 5-hour not known. Week not known.');
  });
});

test('a real relay: the status line reports the limits and the page route answers', async (t) => {
  const R = await relay();
  t.after(async () => { await R.kill().catch(() => {}); await R.remove(); });
  const repo = makeRepo(R.home);
  const a = (await R.call('POST', '/terminals', { cwd: repo })).body;
  const token = await until(() => { try { return sessionToken(a.sessionId); } catch (e) { return null; } }, 'the session\'s token');
  const report = (input) => spawnSync(process.execPath, [STATUS_LINE], { input: JSON.stringify(input), encoding: 'utf8', timeout: 5000, env: { ...process.env, OFFICE_HOOK_URL: R.base + '/commands', OFFICE_TICKET_TOKEN: token } });
  const soon = epoch('2100-01-01T05:00:00Z'), later = epoch('2100-01-04T09:00:00Z');

  await t.test('before any report, neither limit is known', async () => {
    const r = await R.call('GET', '/terminals/usage');
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.body, { ok: true, readAt: null, fiveHour: { known: false }, sevenDay: { known: false } });
  });
  await t.test('a session with limits and no context number still reports them', async () => {
    const out = report({ session_id: a.sessionId, context_window: { used_percentage: null }, rate_limits: { five_hour: { used_percentage: 25, resets_at: soon }, seven_day: { used_percentage: 70, resets_at: later } } });
    assert.match(out.stdout, /context: no reply yet/);
    const body = await until(async () => { const r = (await R.call('GET', '/terminals/usage')).body; return r.fiveHour.known && r; }, 'the limits');
    assert.strictEqual(body.fiveHour.leftPercent, 75);
    assert.strictEqual(body.sevenDay.leftPercent, 30);
    assert.ok(!JSON.stringify(body).includes(token), 'the token is not in the answer');
  });
  await t.test('a session token does not reach the route, and a POST is refused', async () => {
    const asSession = await fetch(R.base + '/terminals/usage', { headers: { 'X-Office-Token': token } });
    assert.ok([401, 403, 404].includes(asSession.status), 'status ' + asSession.status);
    assert.strictEqual((await R.call('POST', '/terminals/usage', {})).status, 404);
  });
  await t.test('limits from another conversation are refused', async () => {
    const r = await fetch(R.base + '/terminals/context', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Office-Token': token }, body: JSON.stringify({ session_id: 'not-mine', limits: { five_hour: { used_percentage: 1, resets_at: soon } } }) });
    assert.strictEqual(r.status, 409);
    assert.strictEqual((await R.call('GET', '/terminals/usage')).body.fiveHour.leftPercent, 75);
  });
});
