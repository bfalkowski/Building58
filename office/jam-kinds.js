// The Jam kinds list in Settings (Advanced tab): every kind of jam with its status (fixed, fixed-not-live, handled,
// by-design or open), the ticket or PR that fixed it and the commit it needs. It reads GET /jams/kinds when Settings
// opens, and a row's Save sends POST /jams/kinds with that row's values (relay/jam-kinds.ts). The list is drawn again
// from the answer, so what shows is what the relay kept. A refusal shows its message and changes nothing.
(function () {
  'use strict';
  const $ = window.byId;
  const dialog = $('settings'), list = $('jamkinds-list'), said = $('jamkinds-said');
  const channel = new URLSearchParams(location.search).get('channel');
  if (!dialog || !list || !said || !channel) return;

  const url = location.origin + '/channels/' + encodeURIComponent(channel) + '/jams/kinds';
  function api(body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url, opt).then((r) => r.text().then((t) => { try { return JSON.parse(t); } catch (e) { return { ok: false, message: 'The relay answered with a page, not JSON (' + r.status + ').' }; } }), () => ({ ok: false, message: 'The relay did not answer.' }));
  }
  const tell = (text, bad) => { said.textContent = text; said.dataset.state = bad ? 'off' : ''; };

  const FIELDS = [['ticket', 'Ticket', 16], ['pr', 'PR', 16], ['commit', 'Commit', 12]];
  function field(label, value, name, size) {
    const l = document.createElement('label'), input = document.createElement('input');
    input.type = 'text'; input.value = value || ''; input.dataset.field = name; input.size = size;
    l.append(label + ' ', input);
    return { l, input };
  }
  function row(k, statuses) {
    const el = document.createElement('div'), head = document.createElement('div'), what = document.createElement('p'), pick = document.createElement('select'), save = document.createElement('button');
    el.className = 'set-row'; el.dataset.kind = k.kind;
    head.append(k.label + ' ');
    for (const s of statuses) { const o = document.createElement('option'); o.value = s; o.textContent = s; pick.append(o); }
    pick.value = k.status; pick.setAttribute('aria-label', 'Status of ' + k.label);
    const fields = FIELDS.map(([name, label, size]) => ({ name, ...field(label, k[name], name, size) }));
    save.type = 'button'; save.className = 'btn'; save.textContent = 'Save'; save.setAttribute('aria-label', 'Save ' + k.label);
    save.addEventListener('click', async () => {
      const body = { kind: k.kind, status: pick.value };
      for (const f of fields) if (f.input.value.trim()) body[f.name] = f.input.value.trim();
      const out = await api(body);
      if (out.ok) { tell('Saved: ' + k.label + ' is ' + out.kind.status + '.'); load(); } else tell(out.message || 'The relay refused.', true);
    });
    head.append(pick);
    what.className = 'set-what';
    what.textContent = k.at ? 'Set ' + k.at.slice(0, 16).replace('T', ' ') + ' UTC.' : 'Never set, so open.';
    el.append(head, ...fields.map((f) => f.l), save, what);
    return el;
  }
  function draw(out) {
    list.textContent = '';
    for (const k of out.kinds) list.append(row(k, out.statuses));
  }
  async function load() { const out = await api(); if (out.ok) draw(out); else tell(out.message || 'The relay did not answer.', true); }

  new MutationObserver(() => { if (dialog.open) load(); }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  if (dialog.open) load();
})();
