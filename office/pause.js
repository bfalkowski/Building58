// The Pause button in the room bar (relay/pause.ts). It reads Pause while the room runs and Resume while it is
// paused, and the banner says since when, until when, and why. Beside Pause, an optional time to pause until
// and Pause now, which also sends Esc to each session in a turn. The time, and an optional date, are read in the
// browser's time zone and sent as a full ISO time with its offset (the next matching moment when there is no
// date), and the banner and the button's title show times in the browser's zone, not the relay's. The relay keeps the state, so a reload shows
// the same button, and the page looks again every LOOK_EVERY, so a pause that ends by itself shows too.
// Each look sends window.roomPause and the room:pause event, for the big red button in the manager's office
// (office/office.js). A click on that button sends office:pause-choice, and the page opens the Pause choice: a
// dialog with the same time box, Pause and Pause now, or the reason and Resume while paused. It never pauses by itself.
// It also wires Send a test notification in Settings (relay/alert.ts), and shows which push setting is in use.
(function () {
  'use strict';
  const $ = window.byId;
  const btn = $('cc-pause'), nowBtn = $('cc-pause-now'), until = $('cc-pause-until'), day = $('cc-pause-date'), set = $('cc-pause-set'), banner = $('cc-paused');
  const channel = new URLSearchParams(location.search).get('channel');
  if (!channel || !btn) return;
  const url = location.origin + '/channels/' + encodeURIComponent(channel);
  const LOOK_EVERY = 10 * 1000;
  function api(path, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url + path, opt).then((r) => r.json().then((j) => Object.assign({ status: r.status }, j)), () => null).catch(() => null);
  }
  const pad = (n) => String(n).padStart(2, '0');
  function iso(d) {
    const off = -d.getTimezoneOffset(), a = Math.abs(off);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00' + (off < 0 ? '-' : '+') + pad(Math.floor(a / 60)) + ':' + pad(a % 60);
  }
  function untilValue(time, date, now) {
    if (!time && !date) return { none: true };
    if (!time) return { error: 'Pick a time as well as the day.' };
    const [h, m] = time.split(':').map(Number), at = new Date(now);
    if (date) { const [y, mo, d] = date.split('-').map(Number); at.setFullYear(y, mo - 1, d); }
    at.setHours(h, m, 0, 0);
    if (!date && at.getTime() <= now) at.setDate(at.getDate() + 1);
    return { value: iso(at) };
  }
  function clock(ms) { return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ').toLowerCase(); }
  function local(ms, now) {
    const d = new Date(ms), n = new Date(now), days = (new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 86400000;
    if (days === 0) return clock(ms);
    const near = days > 0 && days < 7;
    return d.toLocaleDateString('en-US', { weekday: 'short', month: near ? undefined : 'short', day: near ? undefined : 'numeric' }).replace(',', '') + ' ' + clock(ms);
  }
  function reason(p) {
    const since = Date.parse(p.since), end = p.until ? Date.parse(p.until) : null;
    if (!Number.isFinite(since) || (p.until && !Number.isFinite(end))) return p.reason;
    if (p.why === 'manager' && p.reason) return p.reason;
    if (p.why === 'sign-in') return 'Paused because Claude rejected the room\'s sign-in at ' + local(since, since) + '. Run claude setup-token, put the new token in .env, restart the room, then resume.';
    if (p.why === 'usage-limit') return 'Paused because Claude\'s usage limit was reached at ' + local(since, since) + (end ? '. It resumes by itself at ' + local(end, since) : '') + '.';
    return 'Paused by the person at ' + local(since, since) + (end ? ', until ' + local(end, since) : ', until they resume') + '.';
  }
  const choice = $('pause-choice'), pcSaid = $('pc-said'), pcSet = $('pc-set'), pcUntil = $('pc-until'), pcDate = $('pc-date'), pcPause = $('pc-pause'), pcNow = $('pc-now'), pcResume = $('pc-resume');
  function fillChoice() {
    const on = !!(window.roomPause && window.roomPause.paused);
    pcSaid.textContent = on ? window.roomPause.text : 'The room is running. Pick a time to pause until, or leave it empty to pause until you resume.';
    pcSet.hidden = pcPause.hidden = pcNow.hidden = on;
    pcResume.hidden = !on;
  }
  function draw(p) {
    const on = !!(p && p.paused);
    btn.textContent = on ? 'Resume' : 'Pause';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    set.hidden = on;
    banner.hidden = !on;
    btn.title = on ? (p.until ? 'Resume now. Paused until ' + local(Date.parse(p.until), Date.now()) : 'Resume') : '';
    banner.firstElementChild.textContent = on ? reason(p) + ' No session starts and nothing is typed into a session until the room resumes. A session in a turn finishes it, and waits.' : '';
    document.documentElement.dataset.paused = on ? '1' : '';
    const text = on ? reason(p) : '';
    window.roomPause = { paused: on, why: on ? p.why : null, text };
    window.dispatchEvent(new CustomEvent('room:pause', { detail: window.roomPause }));
    if (choice.open) fillChoice();
  }
  let asked = 0;
  async function send(path, body) {
    btn.disabled = nowBtn.disabled = true;
    asked++;
    const r = await api(path, body);
    asked++;
    btn.disabled = nowBtn.disabled = false;
    if (r && r.ok) { draw(r); if (path === '/resume') until.value = day.value = ''; return; }
    banner.hidden = false;
    banner.firstElementChild.textContent = (r && r.message) || 'The relay did not answer.';
  }
  const look = () => { const at = asked; return api('/pause').then((r) => { if (at !== asked) return; if (r && r.ok) draw(r); else if (!r || [401, 403, 404].includes(r.status)) set.hidden = btn.hidden = true; }); };
  function pause(extra, from) {
    const f = from || { time: until, date: day };
    const u = untilValue(f.time.value, f.date.value, Date.now());
    if (u.error) { banner.hidden = false; banner.firstElementChild.textContent = u.error; if (from) pcSaid.textContent = u.error; return; }
    return send('/pause', Object.assign(u.value ? { until: u.value } : {}, extra));
  }
  const chosen = { time: pcUntil, date: pcDate };
  window.addEventListener('office:pause-choice', () => { if (choice.open) return; fillChoice(); choice.showModal(); });
  pcPause.addEventListener('click', async () => { await pause({}, chosen); if (window.roomPause.paused) choice.close(); });
  pcNow.addEventListener('click', async () => { await pause({ now: true }, chosen); if (window.roomPause.paused) choice.close(); });
  pcResume.addEventListener('click', async () => { await send('/resume', {}); if (!window.roomPause.paused) choice.close(); });
  $('pc-close').addEventListener('click', () => choice.close());
  btn.addEventListener('click', () => { if (btn.getAttribute('aria-pressed') === 'true') send('/resume', {}); else pause({}); });
  nowBtn.addEventListener('click', () => pause({ now: true }));
  const testBtn =$('set-ntfy-test'), said = $('set-ntfy-said'), using = $('set-ntfy-using');
  async function showChannel() {
    const r = await api('/pause/test-notification');
    if (!using || !r || !r.ok) return;
    using.textContent = !r.set ? 'No push channel is set.' : 'In use: ' + r.name + ' (host ' + r.host + (r.onEgress ? '' : ', not on the egress list') + ').' + (r.ignored ? ' ' + r.ignored + ' is also set and is not used.' : '');
  }
  if (testBtn) testBtn.addEventListener('click', async () => {
    testBtn.disabled = true; said.textContent = 'Sending...';
    const r = await api('/pause/test-notification', {});
    testBtn.disabled = false;
    said.textContent = r && r.message ? r.message : 'The relay did not answer.';
    showChannel();
  });
  showChannel();
  look();
  window.pollEvery(look, LOOK_EVERY);
})();
