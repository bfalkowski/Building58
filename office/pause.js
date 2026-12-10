// The Pause button in the room bar (relay/pause.ts). It reads Pause while the room runs and Resume while it is
// paused, and the banner says since when, until when, and why. Beside Pause, an optional time to pause until
// and Pause now, which also sends Esc to each session in a turn. The relay keeps the state, so a reload shows
// the same button, and the page looks again every LOOK_EVERY, so a pause that ends by itself shows too.
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const btn = $('cc-pause'), nowBtn = $('cc-pause-now'), until = $('cc-pause-until'), set = $('cc-pause-set'), banner = $('cc-paused');
  const channel = new URLSearchParams(location.search).get('channel');
  if (!channel || !btn) return;
  const url = location.origin + '/channels/' + encodeURIComponent(channel);
  const LOOK_EVERY = 10 * 1000;
  function api(path, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url + path, opt).then((r) => r.json().then((j) => Object.assign({ status: r.status }, j)), () => null).catch(() => null);
  }
  function draw(p) {
    const on = !!(p && p.paused);
    btn.textContent = on ? 'Resume' : 'Pause';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    set.hidden = on;
    banner.hidden = !on;
    banner.firstElementChild.textContent = on ? p.reason + ' No session starts and nothing is typed into a session until the room resumes. A session in a turn finishes it, and waits.' : '';
    document.documentElement.dataset.paused = on ? '1' : '';
  }
  let asked = 0;
  async function send(path, body) {
    btn.disabled = nowBtn.disabled = true;
    asked++;
    const r = await api(path, body);
    asked++;
    btn.disabled = nowBtn.disabled = false;
    if (r && r.ok) { draw(r); if (path === '/resume') until.value = ''; return; }
    banner.hidden = false;
    banner.firstElementChild.textContent = (r && r.message) || 'The relay did not answer.';
  }
  const look = () => { const at = asked; return api('/pause').then((r) => { if (at !== asked) return; if (r && r.ok) draw(r); else if (!r || [401, 403, 404].includes(r.status)) set.hidden = btn.hidden = true; }); };
  btn.addEventListener('click', () => send(btn.getAttribute('aria-pressed') === 'true' ? '/resume' : '/pause', btn.getAttribute('aria-pressed') === 'true' ? {} : (until.value ? { until: until.value } : {})));
  nowBtn.addEventListener('click', () => send('/pause', until.value ? { until: until.value, now: true } : { now: true }));
  look();
  setInterval(look, LOOK_EVERY);
})();
