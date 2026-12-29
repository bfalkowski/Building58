// The Lessons tab in Settings: the room's lessons, the open ones first and then the retired ones with their
// reason. Each open lesson shows its tier, repo, roles, how many times it was seen, and its check ticket or
// "cannot check". The buttons are the person's: make a rule or a finding (a new lesson, or the tier of one),
// edit the text, mark it cannot check, and retire it with a reason. They call POST and PATCH on /lessons
// (relay/lessons.ts). While Use lessons is off the relay answers 409 lessons_off and writes nothing, and the
// tab shows that answer. Every word of a lesson goes in with textContent, since it can hold text from a session.
// relay/test/browser/lessons-tab.test.ts drives it.
(function () {
  'use strict';
  const $ = window.byId;
  const dialog = $('settings'), list = $('lessons-list'), form = $('lessons-form'), said = $('lessons-said');
  const channel = new URLSearchParams(location.search).get('channel');
  if (!dialog || !list || !form || !channel) return;

  const url = (p) => location.origin + '/channels/' + encodeURIComponent(channel) + '/lessons' + p;
  function api(p, method, body) {
    const opt = body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url(p), opt).then((r) => r.text().then((t) => { try { return JSON.parse(t); } catch (e) { return { ok: false, message: 'The relay answered with a page, not JSON (' + r.status + ').' }; } }), () => ({ ok: false, message: 'The relay did not answer.' }));
  }
  const tell = (text, bad) => { said.textContent = text; said.dataset.state = bad ? 'off' : ''; };
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const button = (text, label, go) => { const b = el('button', text, 'btn'); b.type = 'button'; b.setAttribute('aria-label', label); b.addEventListener('click', go); return b; };

  async function change(l, body, done) {
    const out = await api('/' + encodeURIComponent(l.id), 'PATCH', body);
    if (out.ok) { tell(done); await load(); } else tell(out.message || 'The relay refused.', true);
  }
  function ask(row, l, label, initial, go) {
    const old = row.querySelector('.lesson-ask');
    if (old) old.remove();
    const box = el('div', undefined, 'lesson-ask'), input = el('input'), ok = el('button', 'Save', 'btn');
    input.type = 'text'; input.value = initial; input.maxLength = 300; input.setAttribute('aria-label', label + ' for ' + l.id);
    ok.type = 'button'; ok.addEventListener('click', () => go(input.value));
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(input.value); } });
    box.append(input, ' ', ok);
    row.append(box);
    input.focus();
  }

  function openRow(l) {
    const row = el('div', undefined, 'set-row'), head = el('div', l.id + ' ' + l.text + ' '), what = el('p', undefined, 'set-what'), acts = el('div');
    row.dataset.lesson = l.id;
    what.textContent = [l.tier, l.repo, l.roles.join(', '), 'seen ' + l.seen.length + (l.seen.length === 1 ? ' time' : ' times'), l.check ? 'check: ticket ' + l.check : l.cannotCheck ? 'cannot check' : 'no check yet'].join(' · ');
    const other = l.tier === 'rule' ? 'finding' : 'rule';
    acts.append(
      button('Make a ' + other, 'Make ' + l.id + ' a ' + other, () => change(l, { tier: other }, l.id + ' is now a ' + other + '.')), ' ',
      button('Edit', 'Edit ' + l.id, () => ask(row, l, 'Text', l.text, (v) => change(l, { text: v }, 'Saved ' + l.id + '.'))), ' ',
      ...(l.cannotCheck ? [] : [button('Cannot check', 'Mark ' + l.id + ' cannot check', () => change(l, { cannotCheck: true }, l.id + ' is marked cannot check.')), ' ']),
      button('Retire', 'Retire ' + l.id, () => ask(row, l, 'Reason', '', (v) => change(l, { retire: v }, 'Retired ' + l.id + '.')))
    );
    row.append(head, what, acts);
    return row;
  }
  function retiredRow(l) {
    const row = el('div', undefined, 'set-row'), head = el('div', l.id + ' ' + l.text), what = el('p', undefined, 'set-what');
    row.dataset.lesson = l.id;
    what.textContent = 'Retired: ' + l.retired.reason + ' · ' + l.tier + ' · ' + l.repo + ' · seen ' + l.seen.length + (l.seen.length === 1 ? ' time' : ' times');
    row.append(head, what);
    return row;
  }
  function draw(lessons) {
    const open = lessons.filter((l) => !l.retired), gone = lessons.filter((l) => l.retired);
    list.textContent = '';
    list.append(el('h4', 'Open (' + open.length + ')'));
    if (!open.length) list.append(el('p', 'No open lessons.', 'set-what'));
    for (const l of open) list.append(openRow(l));
    list.append(el('h4', 'Retired (' + gone.length + ')'));
    if (!gone.length) list.append(el('p', 'No retired lessons.', 'set-what'));
    for (const l of gone) list.append(retiredRow(l));
  }
  async function load() {
    const out = await api('', 'GET');
    if (out.ok) draw(out.lessons); else tell(out.message || 'The relay did not answer.', true);
  }

  async function post(tier) {
    const box = $('lessons-text');
    const text = box.value, repo = $('lessons-repo').value.trim();
    const out = await api('', 'POST', { text, tier, repo: repo || 'all', roles: ['all'] });
    if (!out.ok) { tell(out.message || 'The relay refused.', true); return; }
    box.value = '';
    tell(out.repeated ? 'Counted again: ' + out.lesson.id + '.' : 'Added ' + out.lesson.id + ' as a ' + tier + '.');
    await load();
  }
  form.addEventListener('submit', (ev) => ev.preventDefault());
  $('lessons-make-rule').addEventListener('click', () => post('rule'));
  $('lessons-make-finding').addEventListener('click', () => post('finding'));

  new MutationObserver(() => { if (dialog.open) load(); }).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  $('set-tab-lessons').addEventListener('click', load);
  if (dialog.open) load();
})();
