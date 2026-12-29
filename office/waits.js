// The Waiting list in the front office (relay/waits-route.ts has GET /waits, the work table of relay/waits.ts): one list of everything that waits,
// with four columns: what waits (the item and why), on whom (the owner and the step), since when, and when the relay looks again. It reads the route
// every five seconds, shows "Nothing waits." for an empty table, and lists the soonest look again first. OfficeWaits.lines(rows, now) gives the
// cells of each row, so the test and the page read the same words. Text goes in with textContent. It is described in docs/manual/work-table.md.
(function () {
  'use strict';
  const channel = new URLSearchParams(location.search).get('channel');
  const OWNER = { relay: 'the relay', you: 'you', pm: 'the PM', dev: 'its Dev', lead: 'the Lead' };
  const STEP = { 1: 'a relay rule', 2: 'a relay retry', 3: 'a session', 4: 'you' };
  const KIND = { task: 'Task', ticket: 'Ticket', 'pm-check': 'PM check of', proposal: 'Proposal', update: 'Update', room: 'Room' };
  const at = (iso) => (iso ? iso.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC') : 'not known');
  function ago(iso, now) {
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
    return m < 1 ? 'now' : m < 90 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago';
  }
  function next(iso, now) {
    const m = Math.round((Date.parse(iso) - now) / 60000);
    return m <= 0 ? 'due now' : m < 90 ? 'in ' + m + ' min' : 'in ' + Math.round(m / 60) + ' h';
  }
  function lines(rows, now) {
    return rows.map((r) => ({
      what: (KIND[r.item.kind] || r.item.kind) + ' ' + (r.item.kind === 'room' || r.item.kind === 'update' ? '' : r.item.id + ' ') + '(' + r.state + '): ' + r.reason,
      on: (OWNER[r.owner] || r.owner) + ', step ' + r.step + ': ' + (STEP[r.step] || ''),
      since: ago(r.since, now), sinceAt: at(r.since),
      looks: next(r.lookAt, now), looksAt: at(r.lookAt)
    }));
  }
  window.OfficeWaits = { lines };
  const section = document.getElementById('waits');
  if (!channel || !section) return;
  const body = document.getElementById('waits-rows'), empty = document.getElementById('waits-empty'), count = document.getElementById('waits-count');
  let drawn = '';
  function draw(s) {
    if (!s || !s.ok) return;
    section.hidden = false;
    const now = Date.now(), cells = lines(s.waits, now), key = JSON.stringify(cells);
    if (key === drawn) return;
    drawn = key;
    count.textContent = String(cells.length);
    empty.hidden = cells.length > 0;
    document.getElementById('waits-table').hidden = cells.length === 0;
    body.textContent = '';
    for (const c of cells) {
      const tr = document.createElement('tr');
      for (const [text, title] of [[c.what], [c.on], [c.since, c.sinceAt], [c.looks, c.looksAt]]) {
        const td = document.createElement('td');
        td.textContent = text;
        if (title) td.title = title;
        tr.append(td);
      }
      body.append(tr);
    }
  }
  const read = () => fetch(location.origin + '/channels/' + encodeURIComponent(channel) + '/waits').then((r) => r.json()).catch(() => null);
  read().then((s) => { if (!s || !s.ok) return; draw(s); window.pollEvery(() => read().then(draw), 5000); });
})();
