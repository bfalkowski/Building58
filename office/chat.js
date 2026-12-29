// The chat board: the relay's news in #office, one chat channel per ticket, and fun ones you
// make. A ticket's is deleted when its PR merges or it is done. A failure's is archived: it is listed
// under Archived, to read (relay/chat.ts). Posting here types nothing into a session, unless
// the post mentions exactly one of them by name, and then only a pointer, once it is idle. Until the first list of channels
// comes, the panel shows Loading (shared/loading.js). If the first list fails, it says so with what to do and reads again.
(function () {
  'use strict';
  const $ = window.byId;
  const section = $('chat');
  const params = new URLSearchParams(location.search);
  const channel = params.get('channel');
  if (!section || !channel) return;
  section.hidden = false;

  const roomsList = $('chat-rooms'), postsList = $('chat-posts'), title = $('chat-room-title'), about = $('chat-room-about');
  const form = $('chat-form'), text = $('chat-text'), note = $('chat-note'), newForm = $('chat-new'), newName = $('chat-new-name'), del = $('chat-delete');
  const url = (p) => location.origin + '/channels/' + encodeURIComponent(channel) + '/chat' + p;
  function api(p, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url(p), opt).then((r) => r.text().then((t) => { try { return JSON.parse(t); } catch (e) { return { ok: false, message: 'The relay answered with a page, not JSON (' + r.status + '). On the public page your sign-in may have run out: reload it.' }; } }), () => ({ ok: false, message: 'The relay did not answer.' }));
  }
  const say = (words, bad) => { note.textContent = words || ''; note.dataset.bad = bad ? '1' : ''; };
  const KIND = { office: 'the relay\'s news', ticket: 'a ticket', failure: 'a failure that blocks PRs', fun: 'fun' };
  const BY = { relay: 'the relay', person: 'you', session: 'a session' };

  let current = 'office';
  try { current = localStorage.getItem('office.chatRoom') || 'office'; } catch (e) { current = 'office'; }
  let rooms = [], shown = '', shownAt = '', lastN = 0, armed = null, showArchived = false;
  try { showArchived = localStorage.getItem('office.chatArchived') === '1'; } catch (e) { showArchived = false; }

  let drawnRooms = '';
  function drawRooms() {
    const state = JSON.stringify([current, rooms, showArchived]);
    if (state === drawnRooms) return;
    drawnRooms = state;
    roomsList.textContent = '';
    const archived = rooms.filter((r) => r.archived);
    for (const r of rooms.filter((x) => !x.archived)) roomsList.append(roomItem(r));
    if (!archived.length) return;
    const li = document.createElement('li'); li.className = 'archived-toggle';
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-expanded', String(showArchived));
    b.textContent = (showArchived ? 'Hide' : 'Show') + ' archived (' + archived.length + ')';
    b.addEventListener('click', () => { showArchived = !showArchived; remember('office.chatArchived', showArchived ? '1' : '0'); drawRooms(); });
    li.append(b); roomsList.append(li);
    if (showArchived) for (const r of archived.slice().sort((a, b) => (a.archived.at < b.archived.at ? 1 : a.archived.at > b.archived.at ? -1 : 0))) roomsList.append(roomItem(r));
  }
  function roomItem(r) {
    const li = document.createElement('li'); li.dataset.kind = r.kind;
    if (r.archived) li.dataset.archived = '1';
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('aria-pressed', String(r.name === current));
    const n = document.createElement('span'); n.textContent = '#' + r.name;
    const s = document.createElement('small'); s.textContent = (r.kind === 'ticket' ? r.title : KIND[r.kind]) + ' · ' + r.posts + (r.posts === 1 ? ' post' : ' posts');
    b.append(n, s);
    b.addEventListener('click', () => pick(r.name));
    li.append(b);
    return li;
  }
  function postItem(p) {
    const li = document.createElement('li'); li.dataset.by = p.by; li.dataset.n = p.n;
    const t = document.createElement('time'); t.dateTime = p.at; t.textContent = new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const body = document.createElement('div');
    const who = document.createElement('b'); who.textContent = p.by === 'person' ? 'you' : p.from; who.title = 'Sent by ' + (BY[p.by] || 'someone');
    body.append(who, document.createTextNode(p.text));
    if (p.mention || p.note) { const e = document.createElement('em'); e.textContent = p.mention ? p.mention + ' will be told once it is idle.' : p.note; body.append(e); }
    li.append(t, body);
    return li;
  }
  function remember(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function pick(name) {
    current = name; shown = ''; lastN = 0; armed = null; del.textContent = 'Delete';
    remember('office.chatRoom', name);
    drawRooms(); loadPosts();
  }
  async function loadPosts() {
    const want = current;
    const fresh = shown !== want;
    const r = await api('/' + encodeURIComponent(want) + (fresh ? '' : '?since=' + lastN));
    if (want !== current) return;
    if (!r.ok) { if (r.error === 'no_chat' && current !== 'office') pick('office'); return; }
    if (!fresh && r.room.createdAt !== shownAt) { shown = ''; return loadPosts(); }
    shownAt = r.room.createdAt;
    title.textContent = '#' + r.room.name;
    about.textContent = r.room.about + (r.room.archived ? ' · archived because ' + r.room.archived.why + ', no new posts' : '') + ' · keeps the newest ' + r.keep;
    text.disabled = !!r.room.archived;
    text.placeholder = r.room.archived ? 'Archived: kept to read' : 'Post as you';
    const atEnd = postsList.scrollHeight - postsList.scrollTop - postsList.clientHeight < 24;
    if (fresh) { postsList.textContent = ''; shown = want; }
    for (const p of r.posts) {
      if (p.replaces) { const old = postsList.querySelector('li[data-n="' + p.replaces + '"]'); if (old) old.remove(); }
      postsList.append(postItem(p)); lastN = p.n;
    }
    while (postsList.children.length > r.keep) postsList.firstChild.remove();
    if (!postsList.children.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No posts yet.'; postsList.append(li); }
    else { const e = postsList.querySelector('.empty'); if (e) e.remove(); }
    if (fresh || atEnd) postsList.scrollTop = postsList.scrollHeight;
  }
  let answered = false;
  async function loadRooms() {
    const r = await api('');
    if (!r.ok) {
      if (r.error === 'terminal_off') { window.Loading.hide(postsList); section.hidden = true; return false; }
      if (!answered) window.Loading.fail(postsList, 'Chat could not be read: ' + String(r.message || 'the relay did not answer').replace(/\.$/, '') + '. Start the relay with bun run office if it is stopped. This panel tries again every 3 seconds.');
      return false;
    }
    answered = true;
    window.Loading.hide(postsList);
    rooms = r.rooms;
    if (!rooms.some((x) => x.name === current)) { current = 'office'; shown = ''; }
    drawRooms();
    return true;
  }
  async function refresh() { if (await loadRooms()) await loadPosts(); }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!text.value.trim()) return;
    const r = await api('/' + encodeURIComponent(current), { text: text.value });
    if (!r.ok) { say(r.message, true); return; }
    say(r.post.note || ''); text.value = '';
    refresh();
  });
  newForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await api('', { name: newName.value });
    if (!r.ok) { say(r.message, true); return; }
    say(''); newName.value = '';
    await loadRooms(); pick(r.room.name);
  });
  del.addEventListener('click', async () => {
    if (armed !== current) {
      armed = current;
      const room = rooms.find((x) => x.name === current);
      del.textContent = room && room.kind === 'ticket' ? 'Press again: keeps a summary on ' + room.ticket : 'Press again to delete #' + current;
      return;
    }
    armed = null; del.textContent = 'Delete';
    const r = await api('/' + encodeURIComponent(current) + '/delete', {});
    say(r.ok ? 'Deleted #' + r.removed + '.' : r.message, !r.ok);
    if (r.ok) pick('office');
    refresh();
  });

  window.Loading.show(postsList);
  loadRooms().then((ok) => {
    if (ok) loadPosts();
    window.pollEvery(refresh, 3000);
  });
})();
