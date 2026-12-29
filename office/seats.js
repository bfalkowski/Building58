// What a session's job does to its title. A plain function, so the tests can run it. Also loaded by
// relay/test/seats.test.ts with pageScript (relay/page-script.ts). Who sits where is the relay's (relay/seats.ts): the page
// draws the person GET /terminals gives each session.
// noDesk (list, known) counts the running sessions of GET /terminals that the roster has no person for, which
// happens when ROOM_DESKS is more than the roster's people. They show on the Floor and in Metrics but get
// no figure, so the page says so: { count, text } with text empty when every session has a desk.
(function () {
  'use strict';
  function noteWork(S, t, setTitle) {
    const lead = t.work && t.work.role === 'lead';
    if (t.task || (t.work && !lead)) S.tasked = true;
    S.work = t.work || null;
    if (t.work && t.work.label && !lead) setTitle(S, t.work.label);
    else if (t.title && (t.task || !S.title)) setTitle(S, t.title);
  }
  const SHOWN = 30;
  function titleBeside(title) {
    const full = String(title || '').replace(/\s+/g, ' ').trim(), chars = Array.from(full);
    if (!full) return { text: '', full: '' };
    return { text: ' · ' + (chars.length > SHOWN ? chars.slice(0, SHOWN - 1).join('').trimEnd() + '…' : full), full };
  }
  const ROLES = { lead: 'Lead', pm: 'PM', manager: 'Manager' }, WHAT = 36;
  function shortTag(S) {
    const w = S && S.work, role = (w && w.role) || (S && S.lead ? 'lead' : '');
    if (ROLES[role]) return { role: ' · ' + ROLES[role], what: '', full: '' };
    if (role !== 'reviewer' || !w.label) return null;
    const full = String(w.label).replace(/^reviewing\s+/, '').replace(/\s+·\s+/, ' ').replace(/\s+/g, ' ').trim(), chars = Array.from(full);
    return { role: '', what: chars.length > WHAT ? chars.slice(0, WHAT - 1).join('').trimEnd() + '…' : full, full };
  }
  function noDesk(list, known) {
    const count = Array.isArray(list) ? list.filter((t) => t && t.id && t.sessionId && t.running !== false && !known.has(t.seat)).length : 0;
    return { count, text: count ? count + (count === 1 ? ' more session has' : ' more sessions have') + ' no desk in this view. The Floor lists them.' : '' };
  }
  const api = { noteWork, titleBeside, shortTag, noDesk };
  window.OfficeSeats = api;
})();
