// The line at the bottom of the room page: how much of the person's Claude subscription is left, for the 5-hour
// limit and the weekly limit, and when each resets, in this browser's time zone:
//   Claude usage: 5-hour 62% left, resets 21:00. Week 40% left, resets Tue 09:00. Read 20:41.
// The relay reads the numbers from the sessions' status line (relay/claude-usage.ts) and gives them on
// GET /terminals/usage; this page never reads them itself. A limit the relay does not know, or knows only from a
// number older than 15 minutes, reads "not known". The page also drops a number it holds longer than that, so a
// relay that stops answering never leaves an old number shown as current.
// Also loaded by relay/test/claude-usage.test.ts with pageScript (relay/page-script.ts).
(function () {
  'use strict';
  const STALE_MS = 15 * 60 * 1000;
  const LOOK_EVERY = 30 * 1000;

  function clock(iso) { return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
  function reset(iso, now, withDay) {
    const t = new Date(iso), day = withDay && t.toDateString() !== new Date(now).toDateString() ? t.toLocaleDateString([], { weekday: 'short' }) + ' ' : '';
    return 'resets ' + day + clock(iso);
  }
  function part(name, w, now, withDay) {
    const ok = w && w.known && now - Date.parse(w.readAt) <= STALE_MS && Date.parse(w.resetsAt) > now;
    return ok ? name + ' ' + w.leftPercent + '% left, ' + reset(w.resetsAt, now, withDay) + '.' : name + ' not known.';
  }
  function line(usage, now) {
    const u = usage || {}, seen = [u.fiveHour, u.sevenDay].filter((w) => w && w.known && now - Date.parse(w.readAt) <= STALE_MS).map((w) => w.readAt).sort().pop();
    return 'Claude usage: ' + part('5-hour', u.fiveHour, now, true) + ' ' + part('Week', u.sevenDay, now, true) + (seen ? ' Read ' + clock(seen) + '.' : '');
  }

  window.ClaudeUsage = { line, STALE_MS };

  const el = typeof document !== 'undefined' && document.getElementById('claude-usage');
  const channel = typeof location !== 'undefined' && new URLSearchParams(location.search).get('channel');
  if (!el || !channel) return;
  let last = null;
  const draw = () => { el.textContent = line(last, Date.now()); };
  function look() {
    fetch(location.origin + '/channels/' + encodeURIComponent(channel) + '/terminals/usage')
      .then((r) => r.json()).then((j) => { last = j && j.ok ? j : null; }, () => { last = null; })
      .catch(() => { last = null; }).then(draw);
  }
  draw();
  look();
  window.pollEvery(look, LOOK_EVERY);
})();
