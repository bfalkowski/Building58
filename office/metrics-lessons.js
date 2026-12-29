// The Lessons card of the Metrics page: how many lessons are open, how many open ones have a check ticket, and how many
// were retired because their check merged (ticket 1485). counts(list) takes the lessons that GET /lessons answers
// (relay/lessons.ts) and returns { open, checked, retired }:
//   open     lessons not retired
//   checked  open lessons whose check names a ticket that is not done yet
//   retired  lessons retired with the reason "check merged in ticket N", which only a done check ticket gives
// A lesson the person retired by hand is in none of the three. The card reads the lessons once when the page opens and
// shows an error line when the relay does not answer; it draws nothing in the charts, so the range does not change it.
(function (root) {
  'use strict';
  const MERGED = /^check merged in ticket /;

  function counts(list) {
    const all = Array.isArray(list) ? list : [];
    return {
      open: all.filter((l) => !l.retired).length,
      checked: all.filter((l) => !l.retired && l.check).length,
      retired: all.filter((l) => l.retired && MERGED.test(String(l.retired.reason || ''))).length
    };
  }

  function draw(box, list) {
    const c = counts(list);
    box.innerHTML = '';
    const dl = document.createElement('dl');
    dl.className = 'about-list';
    for (const [k, v] of [['Open lessons', c.open], ['Open lessons with a check ticket', c.checked], ['Retired by a merged check', c.retired]]) {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = String(k); dd.textContent = String(v); dd.dataset.count = String(k);
      dl.append(dt, dd);
    }
    box.append(dl);
  }

  root.MetricsLessons = { counts, draw };
  if (typeof document === 'undefined') return;
  const channel = new URLSearchParams(location.search).get('channel');
  const box = document.getElementById('lessons-counts');
  if (!box || !channel) return;
  box.textContent = 'Reading...';
  fetch(location.origin + '/channels/' + encodeURIComponent(channel) + '/lessons').then((r) => r.json()).then((j) => {
    if (!j.ok) { box.textContent = j.message || 'The relay did not answer.'; return; }
    draw(box, j.lessons);
  }).catch(() => { box.textContent = 'The relay did not answer.'; });
})(typeof window !== 'undefined' ? window : globalThis);
