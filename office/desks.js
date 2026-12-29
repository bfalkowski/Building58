// What each desk on the Floor says, from the relay (GET /floor, relay/desk.ts): its ticket's column,
// its PR with CI and review, the next step and who owns it, and Safe to stop. office/front-view.js draws
// it on each seat and card, and how tired the Lead is (relay/lead-tired.ts). This file asks the relay and does the stops: a desk's Stop, and Stop all
// safe in the header of the workers row. The relay checks each desk again before it stops it.
// While the first read of the Floor fails, it sends office:floor-failed with the words to show in the workers row,
// and tries again every 3 seconds.
// When the Lead's session has ended, a line above the seats says so, with Bring back as the Lead, which office/terminal.js does.
(function () {
  'use strict';
  const $ = window.byId;
  const params = new URLSearchParams(location.search);
  const channel = params.get('channel');
  const allBtn = $('stop-safe'), note = $('stop-note');
  if (!channel || !allBtn) return;
  const at = (p) => location.origin + '/channels/' + encodeURIComponent(channel) + p;
  let desks = {}, busy = false;
  const gone = document.createElement('p'), goneText = document.createElement('span'), goneBtn = document.createElement('button');
  gone.className = 'cc-ask'; gone.id = 'lead-gone'; gone.setAttribute('role', 'status'); gone.hidden = true;
  goneBtn.type = 'button'; goneBtn.className = 'btn primary'; goneBtn.textContent = 'Bring back as the Lead';
  goneBtn.addEventListener('click', () => window.dispatchEvent(new CustomEvent('office:bring-back-lead')));
  gone.append(goneText, goneBtn);
  const seats = $('seats');
  if (seats) seats.before(gone);
  function drawGone(ended) {
    gone.hidden = !ended;
    goneText.textContent = ended ? ended.says : '';
  }
  function say(text, bad) { note.textContent = text || ''; note.hidden = !text; note.dataset.bad = bad ? '1' : ''; }
  function publish() {
    window.OFFICE_DESKS = desks;
    window.dispatchEvent(new CustomEvent('office:desks', { detail: desks }));
    const safe = Object.values(desks).filter((d) => d.stop && d.stop.safe).length;
    allBtn.hidden = !safe;
    allBtn.textContent = 'Stop all safe · ' + safe;
  }
  const failed = (why) => window.dispatchEvent(new CustomEvent('office:floor-failed', { detail: 'The workers could not be read: ' + String(why).replace(/\.$/, '') + '. Start the relay with bun run office if it is stopped. This row tries again every 3 seconds.' }));
  async function poll() {
    try {
      const r = await fetch(at('/floor')).then((x) => x.json());
      if (!r || !r.ok) { failed((r && r.message) || 'the relay did not answer'); return; }
      const next = {};
      for (const s of r.sessions) if (s.desk) next[s.terminal] = Object.assign({ name: s.name, lead: s.role === 'Lead', tired: s.tired || null }, s.desk);
      desks = next;
      window.dispatchEvent(new CustomEvent('office:floor', { detail: { sessions: r.sessions, pm: r.pm || null, manager: r.manager || null } }));
      drawGone(r.leadEnded || null);
      publish();
    } catch (e) { failed('the relay did not answer'); }
  }
  async function stop(body, what) {
    if (busy) return;
    busy = true;
    say('Stopping ' + what, false);
    try {
      const r = await fetch(at('/floor/stop'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json());
      if (r.ok) say(r.stopped.length ? 'Stopped ' + r.stopped.map((x) => x.name).join(', ') + '.' : 'Nobody was safe to stop.', false);
      else say(r.message || 'Not stopped.', true);
    } catch (e) { say('The relay did not answer.', true); }
    busy = false;
    poll();
  }
  allBtn.addEventListener('click', () => stop({ all: true }, 'every desk that is safe to stop'));
  window.addEventListener('office:stop-desk', (ev) => { const d = desks[ev.detail]; if (d) stop({ who: ev.detail }, d.name); });
  poll(); window.pollEvery(poll, 3000);
})();
