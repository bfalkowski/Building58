// Draws one head-to-head comparison (relay/head-to-head-compare.ts, the `headToHead` of GET /metrics and of a ticket from
// GET /tickets) as a table of facts, one column for each side: the Metrics page and the ticket on the Board both call
// window.officeHeadToHead.render(pair). It only draws. There is no score and no winner: the person reads the columns and picks.
// A side with no record of a fact says "not recorded". The tokens, diff and skill calls are the Dev's last session and its committed work.
(function () {
  'use strict';
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
  const ROWS = [
    { name: 'Skill set', get: (s) => s.skillSet || 'none' },
    { name: 'Review rounds to a merge verdict', get: (s) => (s.rounds === null ? 'no merge verdict' : s.rounds) },
    { name: 'Fix-now findings in each round', get: (s) => (s.fixNow.length ? s.fixNow.join(', ') : 'none') },
    { name: 'Minutes to the merge verdict', get: (s) => (s.minutes === null ? 'none' : s.minutes) },
    { name: 'CI', get: (s) => s.ci || 'none' },
    { name: 'Last verdict', get: (s) => s.verdict || 'none' },
    { name: 'Dev tokens and turns', get: (s) => (s.tokens ? s.tokens.tokens.toLocaleString('en-US') + ' tokens in ' + count(s.tokens.turns, 'turn', 'turns') : 'not recorded') },
    { name: 'Size of the diff', get: (s) => (s.diff ? count(s.diff.files, 'file', 'files') + ', +' + s.diff.added + ' -' + s.diff.removed : 'not recorded') },
    { name: 'Tests added', get: (s) => (s.diff ? count(s.diff.tests, 'test', 'tests') + ' in ' + count(s.diff.testFiles, 'test file', 'test files') : 'not recorded') },
    { name: 'Skill calls by the Dev', get: (s) => (s.skillCalls ? count(s.skillCalls.calls, 'call', 'calls') + (s.skillCalls.names.length ? ': ' + s.skillCalls.names.map((n) => n.name + ' x' + n.count).join(', ') : '') : 'not recorded') },
    { name: 'Findings of the last round', get: (s) => (s.findings.length ? s.findings.map((f) => f.label + ' (' + f.weight + '): ' + f.text).join('; ') : 'none') }
  ];
  function render(p) {
    const box = el('div', 'h2h');
    box.dataset.pair = p.id;
    box.append(el('h3', null, 'Ticket ' + (p.ticket || '?')));
    if (!p.finished) { box.append(el('p', 'sub', p.why)); return box; }
    const table = el('table', 'h2h-table'), head = table.createTHead().insertRow(), body = table.createTBody();
    head.append(el('th'));
    for (const s of p.sides) { const th = el('th', null, 'Side ' + s.side); th.dataset.side = s.side; head.append(th); }
    for (const { name, get } of ROWS) {
      const row = body.insertRow();
      row.append(el('th', null, name));
      for (const s of p.sides) { const td = el('td', null, String(get(s))); td.dataset.side = s.side; row.append(td); }
    }
    box.append(table);
    return box;
  }
  window.officeHeadToHead = { render, ROWS };
})();
