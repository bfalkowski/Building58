// A setting of kind info (the building page room id) is a read-only field with a Copy button and, when the row has a warning, its one line.
// A setting of kind secret (the building page publish token) is drawn as a password field that is never filled: its row says only whether it is set.
// The Claude Code panel under the office: terminals running `claude` on this computer, one
// per worker. The relay runs them (relay/terminal.ts) and keeps them going while you look at
// another one. Clicking a person shows their session here. Reloading the page reconnects.
// Needs the page to be opened through the relay with ?channel= (shared/key.js sends the relay key).
(function () {
  'use strict';
  const $ = window.byId;
  const box = $('cc-term'), form = $('cc-form'), cwdIn = $('cc-cwd'), resumeIn = $('cc-resume'), startBtn = $('cc-start'), stopBtn = $('cc-stop');
  const status = $('cc-status'), note = $('cc-note'), title = $('cc-title');
  const params = new URLSearchParams(location.search);
  const channel = params.get('channel');

  function say(text, state) { status.textContent = text; status.dataset.state = state || ''; }
  let heldUntil = 0;
  function tell(text, state) { heldUntil = Date.now() + 15000; say(text, state); const s = $('settings-said'); if (s && $('settings').open) { s.textContent = text; s.dataset.state = state || ''; } }
  function off(text) { note.textContent = text; note.hidden = false; startBtn.disabled = true; cwdIn.disabled = true; resumeIn.disabled = true; box.hidden = true; say('Off', 'off'); }
  if (!channel) { off('Needs a relay. To run Claude Code here, start the room with the relay on your own computer: RELAY_KEY=$(openssl rand -hex 16) bun run office, then open the link it prints.'); return; }
  if (!window.Terminal || !window.FitAddon) { off('The terminal library did not load, so the panel is off. Check the network and reload.'); return; }

  const url = (p, area) => location.origin + '/channels/' + encodeURIComponent(channel) + (area || '/terminals') + p;
  function api(p, body, area) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url(p, area), opt).then((r) => r.json().then((j) => Object.assign({ status: r.status }, j)), () => ({ ok: false, message: 'The relay did not answer.' }))
      .catch(() => ({ ok: false, message: 'The relay did not answer.' }));
  }
  const store = (area, k, v) => { try { if (v === undefined) return area.getItem(k); if (v === null) area.removeItem(k); else area.setItem(k, v); } catch (e) { return null; } return null; };
  cwdIn.value = store(localStorage, 'office.cwd') || '~';

  const term = new window.Terminal({
    fontFamily: '"Roboto Mono", ui-monospace, monospace', fontSize: 13, lineHeight: 1.15, cursorBlink: true, scrollback: 5000,
    theme: { background: '#0c0f14', foreground: '#dbe7ee', cursor: '#e3b26a', selectionBackground: 'rgba(127, 216, 255, 0.25)',
      black: '#1b222c', red: '#f08c7e', green: '#8fd19e', yellow: '#f0c25e', blue: '#8fb0e3', magenta: '#c79be0', cyan: '#7fd8d0', white: '#dbe7ee',
      brightBlack: '#5c6773', brightRed: '#ffa69b', brightGreen: '#a9e4b6', brightYellow: '#ffd77f', brightBlue: '#a9c4ee', brightMagenta: '#dab4ef', brightCyan: '#9ae6df', brightWhite: '#ffffff' }
  });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(box);
  const fitWhenLaidOut = () => { try { fit.fit(); return true; } catch (e) { return false; } };
  fitWhenLaidOut();

  const chunks = [];
  let current = null, es = null, restored = false, timer = null, replaying = false, sending = false;
  const SOLO = new Set(['\r', '\n', '\u0003', '\u0015']);
  let keys = null, keysFailed = null;
  function openKeys(id) {
    if (!window.WebSocket || keys || keysFailed === id) return;
    const mine = { id, sock: null };
    keys = mine;
    api('/' + id + '/keys-ticket', {}).then((r) => {
      if (keys !== mine) return;
      if (!r.ok) { keys = null; keysFailed = id; return; }
      const sock = mine.sock = new WebSocket(url('/' + id + '/keys?ticket=' + encodeURIComponent(r.ticket)).replace(/^http/, 'ws'));
      let opened = false;
      sock.addEventListener('open', () => { opened = true; });
      sock.addEventListener('close', (ev) => { if (keys === mine) keys = null; if (!opened || ev.code === 1008) keysFailed = id; });
    });
  }
  function closeKeys() { const k = keys; keys = null; keysFailed = null; if (k && k.sock) k.sock.close(); }
  function flushKeys() {
    clearTimeout(timer); timer = null;
    if (sending || !chunks.length) return;
    const { id, data } = chunks.shift();
    sending = true;
    api('/' + id + '/input', { data }).then(() => { sending = false; flushKeys(); });
  }
  // While old output replays, xterm answers the questions in it, such as the cursor position. Those answers must not reach the session.
  term.onData((d) => {
    if (!current || !current.running || current.round || replaying) return;
    if (keys && keys.sock && keys.id === current.id && keys.sock.readyState === WebSocket.OPEN && !sending && !chunks.length) { keys.sock.send(d); return; }
    openKeys(current.id);
    const last = chunks[chunks.length - 1], solo = SOLO.has(d);
    if (last && last.id === current.id && !last.solo && !solo) last.data += d;
    else chunks.push({ id: current.id, data: d, solo });
    if (!timer) timer = setTimeout(flushKeys, 8);
  });
  let byHand = false;
  const atBottom = () => term.buffer.active.viewportY >= term.buffer.active.baseY;
  const hand = { wheel: () => true, touchstart: () => true, pointerdown: (e) => e.target.classList.contains('xterm-viewport'), keydown: (e) => e.shiftKey && (e.key === 'PageUp' || e.key === 'Home') };
  for (const kind of Object.keys(hand)) box.addEventListener(kind, (e) => { if (hand[kind](e)) byHand = true; }, { passive: true, capture: true });
  const follow = () => { if (atBottom()) byHand = false; else if (!byHand) term.scrollToBottom(); };
  box.addEventListener('scroll', () => requestAnimationFrame(follow), { passive: true, capture: true });
  let sizeTimer = null;
  function refit() {
    if (!fitWhenLaidOut()) return;
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(() => { if (current && current.running && !current.stopping) api('/' + current.id + '/resize', { cols: term.cols, rows: term.rows }); }, 120);
  }
  if (window.ResizeObserver) new ResizeObserver(refit).observe(box); else window.addEventListener('resize', refit);

  const short = (id) => String(id || '').slice(0, 8);
  const home = (p) => String(p || '').replace(/^\/(Users|home)\/[^/]+/, '~');
  const workerOf = (id) => window.run ? window.run.state().workers.find((w) => w.session && w.session.terminal === id) : null;
  function show() {
    const t = current, running = !!(t && t.running);
    stopBtn.hidden = !running; if (typeof reviewBtn !== 'undefined') reviewBtn.hidden = !running;
    if (typeof receiptBtn !== 'undefined') { receiptBtn.hidden = !running; if (!running) receiptBox.hidden = true; }
    const w = t && workerOf(t.id);
    const named = window.OfficeSeats.titleBeside(w && w.session && w.session.customTitle);
    title.textContent = w ? 'Claude Code · ' + w.name + named.text : 'Claude Code';
    title.title = named.full ? w.name + ' · ' + named.full : '';
    if (running && t.round) say('A seat in round ' + t.round + ': read-only, so watching never changes the play. To see everything it did, open Steps in Games.', 'on');
    else if (running && Date.now() >= heldUntil) say('Running in ' + home(t.cwd) + ' · session ' + short(t.sessionId), 'on');
  }
  function b64(s) { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function attach(id, auto) {
    if (current && current.id === id && es) { if (!auto) restored = false; return; }
    flushKeys();
    closeKeys();
    if (es) es.close();
    restored = !!auto;
    current = { id, running: false }; store(sessionStorage, 'office.terminal', id);
    stopAsk.hidden = true;
    const stream = es = new window.RelayStream(url('/' + id + '/stream'));
    stream.addEventListener('hello', (m) => {
      const t = JSON.parse(m.data);
      term.reset(); current = t; replaying = t.replay > 0;
      store(sessionStorage, 'office.session', t.sessionId);
      if (t.cwd && document.activeElement !== cwdIn) cwdIn.value = home(t.from || t.cwd);
      show(); refit();
      if (t.running && !t.round) openKeys(t.id);
    });
    stream.addEventListener('out', (m) => {
      if (replaying) term.write(b64(JSON.parse(m.data)), () => { replaying = false; follow(); });
      else term.write(b64(JSON.parse(m.data)), follow);
    });
    stream.addEventListener('exit', (m) => {
      const e = JSON.parse(m.data);
      stream.close(); if (es === stream) es = null;
      closeKeys();
      const wasLead = !!(current && current.lead);
      current = null; store(sessionStorage, 'office.terminal', null); show(); stopAsk.hidden = true;
      if (wasLead) {
        const how = 'The Lead\'s session ' + (e.stopped ? 'was stopped' : 'ended' + (e.code ? ' (exit ' + e.code + ')' : '')) + '. No session is the Lead now. ';
        tell(how, 'off');
        sync().then((r) => tell(how + (!r || !r.ok ? 'The relay did not answer. Bring back as the Lead shows once it does.' : !r.enabled ? 'Terminals are turned off, so it cannot come back now.' : r.restore ? 'To return it as the Lead, press Bring back as the Lead.' : 'It had no saved conversation, so it cannot come back. Make another session the Lead with Make this the Lead.'), 'off'));
      }
      else say((e.stopped ? 'Stopped' : 'Ended' + (e.code ? ' (exit ' + e.code + ')' : '')) + '. Click a worker, or add one.', 'off');
      term.write('\r\n\x1b[2m[Claude Code ' + (e.stopped ? 'stopped' : 'ended') + ']\x1b[0m\r\n');
    });
    stream.addEventListener('error', () => {
      if (stream !== es) return;
      if (stream.readyState === window.RelayStream.CLOSED) { es = null; current = null; show(); say('That session is gone. Click a worker, or add one.', 'off'); }
      else say('Reconnecting', 'wait');
    });
  }

  const { PR_URL, prBrief, manualReview } = window.OfficeReviews;
  async function reviewerStarted(r) {
    if (!r.ok) { tell('Could not start a reviewer: ' + (r.message || 'the relay did not answer.'), 'off'); return false; }
    await sync();
    const w = workerOf(r.id), name = w ? w.name : 'A worker';
    tell(name + ' is starting a review. Click them to watch.', 'wait');
    return true;
  }
  async function reviewPr(from, pr) {
    return reviewerStarted(await api('', { from, pr, prompt: prBrief(pr), cols: term.cols, rows: term.rows }, '/checkouts'));
  }
  async function addReviewer(cwd, prompt) {
    return reviewerStarted(await api('', { cwd, title: 'Review', role: 'reviewer', prompt, cols: term.cols, rows: term.rows }));
  }
  const reviewBtn = document.createElement('button');
  reviewBtn.type = 'button'; reviewBtn.className = 'btn'; reviewBtn.id = 'cc-review'; reviewBtn.hidden = true; reviewBtn.textContent = 'Get a review';
  const openedPr = new Map();
  const sessionKey = (id) => String(id || '').slice(0, 8);
  async function knownPrOf(t) {
    if (t.sessionId && openedPr.has(sessionKey(t.sessionId))) return openedPr.get(sessionKey(t.sessionId));
    if (!t.task) return null;
    const r = await api('/' + encodeURIComponent(t.task), undefined, '/tasks');
    return r.ok && r.task ? r.task.pr : null;
  }
  reviewBtn.addEventListener('click', async () => {
    if (!current || !current.running || reviewBtn.disabled) return;
    reviewBtn.disabled = true;
    try {
      const t = terms.find((x) => x.id === current.id) || current;
      const plan = manualReview(t, t.work && t.work.pr ? null : await knownPrOf(t));
      if (plan.pr) await reviewPr(plan.from, plan.pr); else await addReviewer(plan.cwd, plan.prompt);
    } finally { reviewBtn.disabled = false; }
  });
  stopBtn.before(reviewBtn);
  const receiptBtn = document.createElement('button'), receiptBox = document.createElement('div');
  receiptBtn.type = 'button'; receiptBtn.className = 'btn'; receiptBtn.id = 'cc-receipt-btn'; receiptBtn.hidden = true; receiptBtn.textContent = 'Receipt';
  receiptBtn.title = 'What this session was given, by size and hash. No text is kept.';
  receiptBox.id = 'cc-receipt'; receiptBox.className = 'cc-note'; receiptBox.hidden = true;
  stopBtn.before(receiptBtn); note.after(receiptBox);
  function receiptRows(r) {
    const head = document.createElement('p');
    head.textContent = 'Model ' + r.model + ', Claude Code ' + (r.claudeVersion || 'unknown') + ', ' + r.parts.length + ' parts. Loaded means delivered and readable, not read by the model.';
    const table = document.createElement('table');
    for (const p of r.parts) {
      const row = table.insertRow();
      for (const text of [p.kind, p.name, p.bytes + ' bytes', p.sha256.slice(0, 12), p.how, p.loaded ? 'loaded' : 'NOT loaded: ' + (p.why || '')]) row.insertCell().textContent = text;
      if (!p.loaded) row.dataset.state = 'off';
    }
    return [head, table];
  }
  receiptBtn.addEventListener('click', async () => {
    if (!receiptBox.hidden) { receiptBox.hidden = true; return; }
    if (!current || !current.running) return;
    const r = await api('/' + current.id + '/receipt');
    receiptBox.replaceChildren(...(r.ok && r.receipt ? receiptRows(r.receipt) : [Object.assign(document.createElement('p'), { textContent: r.message || 'This session has no receipt.' })]));
    receiptBox.hidden = false;
  });
  const settingsDlg = $('settings'), settingsBtn = document.createElement('button');
  settingsBtn.type = 'button'; settingsBtn.className = 'btn'; settingsBtn.id = 'cc-settings'; settingsBtn.textContent = 'Settings';
  settingsBtn.setAttribute('aria-haspopup', 'dialog');
  $('cc-update-off').after(settingsBtn);
  function openSettings(at) {
    $('settings-said').textContent = ''; settingsDlg.showModal(); sync();
    const head = at && $(at);
    if (head) { window.settingsTabs.showFor(head); head.closest('section').scrollIntoView({ block: 'start' }); }
  }
  settingsBtn.addEventListener('click', () => openSettings());
  $('settings-close').addEventListener('click', () => settingsDlg.close());
  $('settings-signout').addEventListener('click', () => {
    tell(window.relayKey.forget() ? 'Signed out. Open the link with the key again to sign back in.' : 'Could not sign out: this browser does not let the page change its storage.', '');
  });
  let settingsPressed = false;
  settingsDlg.addEventListener('pointerdown', (ev) => { settingsPressed = ev.target === settingsDlg; });
  settingsDlg.addEventListener('click', (ev) => { if (ev.target === settingsDlg && settingsPressed) settingsDlg.close(); });
  function settingRow(into, controls, what) {
    const row = document.createElement('div'), line = document.createElement('div'), p = document.createElement('p');
    row.className = 'set-row'; p.className = 'set-what'; p.textContent = what;
    line.append(...controls); row.append(line, p); $(into).append(row);
    return { row, what: p };
  }
  function markRow(row, on) {
    if (!row) return;
    row.dataset.changed = on ? 'true' : 'false';
    let mark = row.querySelector('.set-mark');
    if (!mark) { mark = document.createElement('span'); mark.className = 'set-mark'; mark.textContent = 'changed'; mark.title = 'Not the default'; row.firstElementChild.append(mark); }
    mark.hidden = !on;
  }
  const standard = [];
  const markExtras = () => { for (const [row, on] of standard) markRow(row, on()); };
  const summary = { reviews: '', autopilot: '', lead: '', huddle: '' }, summaryOn = { reviews: false, autopilot: false, lead: false, huddle: false };
  const CHIPS = [['autopilot', 'set-ap-title', 'Autopilot'], ['lead', 'set-lead-title', 'The Lead'], ['reviews', 'set-reviews-title', 'Reviews'], ['huddle', 'set-huddle-title', 'Huddle']];
  const chips = CHIPS.map(([k, at, name]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'ob-chip'; b.dataset.chip = k; b.hidden = true; b.title = 'Opens Settings at ' + name;
    b.setAttribute('aria-haspopup', 'dialog');
    b.addEventListener('click', () => openSettings(at));
    $('ob-chips').append(b);
    return b;
  });
  const huddleBox = $('huddle-lead');
  standard.push([$('huddle-lead-label'), () => !huddleBox.checked]);
  huddleBox.addEventListener('change', () => {
    markExtras();
    summary.huddle = huddleBox.checked ? 'Huddle: tells the Lead' : 'Huddle: Floor only';
    summaryOn.huddle = false;
    drawSummary();
  });
  function drawSummary() {
    chips.forEach((b) => { const k = b.dataset.chip; b.textContent = summary[k]; b.hidden = !summary[k]; b.dataset.on = summaryOn[k] ? '1' : ''; });
  }

  const LEVELS = [
    { n: 0, name: 'You drive', want: { auto: true, again: false, board: false, stops: false, merge: false, starts: false, autopilot: false, exhibit: false },
      what: 'The relay reviews each new PR one time and sends the findings to the Dev. You start, move and merge all work.' },
    { n: 1, name: 'Review loop', rung: 'rung 1, with its limit on rounds', want: { auto: true, again: true, board: false, stops: false, merge: false, starts: false, autopilot: false, exhibit: false },
      what: 'After each push, a reviewer checks the new commits. The Dev fixes and the reviewer checks again, without you. Each PR gets a limited number of automatic reviews: 3, unless you change it on the Reviews and PRs tab. You start, move and merge all work.' },
    { n: 2, name: 'The Lead keeps work moving', rung: 'rung 2', want: { auto: true, again: true, board: true, stops: true, merge: false, starts: false, autopilot: false, exhibit: false },
      what: 'The Lead moves cards on the Board and accepts tickets from Triage. It also stops sessions that are safe to stop. You start and merge work.' },
    { n: 3, name: 'The Lead starts tickets', rung: 'rung 3, the start rung', want: { auto: true, again: true, board: true, stops: true, merge: false, starts: true, autopilot: false, exhibit: false },
      what: 'The Lead also starts Ready tickets that you approved, one at a time. The two numbers in the Lead section set its limits. When it has used all its starts, that switch goes off and the level shows as custom. You merge work.' },
    { n: 4, name: 'The Lead merges', rung: 'rung 4, the merge rung', want: { auto: true, again: true, board: true, stops: true, merge: true, starts: true, autopilot: false, exhibit: false },
      what: 'The Lead also merges a PR when it is ready: a review of the latest commit is posted, each blocking finding is fixed, all checks pass, it merges into main with no conflicts, and no decision is left for you. It never merges a change to CLAUDE.md or the constitution. You approve tickets and do the work it gives back to you.' },
    { n: 5, name: 'Autopilot', rung: 'rungs 3 and 4, run by the relay', want: { auto: true, again: true, board: true, stops: true, merge: false, starts: false, autopilot: true, exhibit: false },
      what: 'The relay does the full loop itself. It starts each approved Ready ticket, reviews each push, sends findings to the Dev, and merges when the review says merge and all checks pass. It needs no Lead. Only the relay starts and merges work. A Lead keeps three rights: stop a session the Floor calls safe to stop, move a task to Done once its PR has merged, and ask the relay to review a task\'s PR. You approve tickets and do the work it puts in Waiting on you.' },
    { n: 6, name: 'Autopilot with evidence', rung: 'level 5 with one more check', want: { auto: true, again: true, board: true, stops: true, merge: false, starts: false, autopilot: true, exhibit: true },
      what: 'Level 5, and the relay also merges only when the nightly Exhibit run has stored meets_policy for the PR\'s head commit. It waits for that verdict without handing the PR over, and gives you the PR when Exhibit says needs_person or error, or stays inconclusive for two nights. Exhibit must run on the repo\'s PRs, or nothing merges. You approve tickets and do the work it puts in Waiting on you.' }
  ];
  const wantOf = (L) => (L.n >= 5 && !boardTerm ? Object.assign({}, L.want, { board: false }) : L.want);
  const trust = { reviews: null, autopilot: null, settings: null, pick: null, busy: false };
  const levelsBox = document.createElement('div'), levelsNote = document.createElement('p'), levelsApply = document.createElement('button');
  levelsBox.setAttribute('role', 'radiogroup'); levelsBox.setAttribute('aria-label', 'Trust level');
  levelsNote.className = 'set-what'; levelsApply.type = 'button'; levelsApply.className = 'btn'; levelsApply.id = 'set-level-apply';
  const levelInputs = LEVELS.map((L) => {
    const label = document.createElement('label'), input = document.createElement('input'), head = document.createElement('span'), p = document.createElement('p');
    label.className = 'set-level'; input.type = 'radio'; input.name = 'trust-level'; input.value = String(L.n);
    head.innerHTML = '<b></b> <small></small>'; head.querySelector('b').textContent = L.n + '. ' + L.name; head.querySelector('small').textContent = L.rung ? '(' + L.rung + ')' : '';
    p.className = 'set-what'; p.textContent = L.what;
    const text = document.createElement('span'); text.append(head, p);
    label.append(input, text); levelsBox.append(label);
    input.addEventListener('change', () => { trust.pick = L.n; drawLevels(); });
    return input;
  });
  const monitor = document.createElement('p'); monitor.className = 'set-what'; monitor.textContent = 'Rung 5 is not built yet. It is a monitor that watches what shipped and files tickets.';
  const brakeNote = document.createElement('p'); brakeNote.className = 'set-what'; brakeNote.id = 'set-brake-note';
  const barsBox = document.createElement('ul'); barsBox.id = 'set-bars'; barsBox.className = 'set-what';
  $('set-levels').append(levelsBox, monitor, levelsApply, brakeNote, levelsNote, barsBox);
  const BAR_STATE = { met: 'met', 'not-yet': 'not yet', none: 'no shadow run' };
  function drawBars(r) {
    if (!r || !r.ok || !Array.isArray(r.bars)) return;
    barsBox.replaceChildren(...r.bars.map((b) => {
      const li = document.createElement('li');
      li.dataset.rung = String(b.rung); li.dataset.state = b.state;
      li.textContent = 'Bar for rung ' + b.rung + ': ' + b.bar.share + '% agreement, ' + b.bar.cases + ' cases, ' + b.bar.days + ' days'
        + (b.bar.setAt ? ' (set ' + new Date(b.bar.setAt).toLocaleString() + ')' : ' (default)') + '. Shadow: ' + BAR_STATE[b.state]
        + (b.state === 'none' ? '' : ', ' + b.share + '% over ' + b.cases + ' cases in ' + b.days + ' days') + '.'
        + (b.changedDuringRun ? ' The bar changed during the run.' : '') + (b.state === 'met' ? ' Meeting the bar turns nothing on.' : '');
      return li;
    }));
  }
  function switchesNow() {
    if (!trust.reviews || !trust.autopilot || !trust.settings) return null;
    return { auto: trust.reviews.auto, again: trust.reviews.again, board: !!(boardTerm && boardTerm.board), stops: !!settingOf('leadStops'), merge: !!(boardTerm && boardTerm.merge), starts: !!(boardTerm && boardTerm.starts), autopilot: !!trust.autopilot.on, exhibit: !!settingOf('autopilotExhibit') };
  }
  const KEYS = ['auto', 'again', 'board', 'stops', 'merge', 'starts', 'autopilot', 'exhibit'];
  const NAMES = { auto: 'Review PRs automatically', again: 'Review again after each push', board: 'Let the Lead move the board', stops: 'Let the Lead stop sessions', merge: 'Let the Lead merge', starts: 'Let the Lead start tickets', autopilot: 'Autopilot', exhibit: 'Merge only when Exhibit passes' };
  function levelNow(now) { const L = now && LEVELS.find((x) => KEYS.every((k) => wantOf(x)[k] === now[k])); return L ? L.n : null; }
  function drawLevels() {
    markExtras();
    const now = switchesNow();
    if (!now) return;
    const at = levelNow(now), pick = trust.pick !== null ? trust.pick : at;
    levelInputs.forEach((input, i) => { input.checked = pick === i; input.disabled = trust.busy; input.closest('label').dataset.now = String(at === i); });
    const L = pick !== null ? LEVELS[pick] : null;
    const changes = L ? KEYS.filter((k) => wantOf(L)[k] !== now[k]) : [];
    const needsLead = changes.some((k) => ['board', 'merge', 'starts'].includes(k) && wantOf(L)[k]) && !boardTerm;
    levelsApply.hidden = !L || !changes.length;
    levelsApply.disabled = trust.busy || needsLead;
    if (L) levelsApply.textContent = trust.busy ? 'Setting level ' + L.n + '…' : 'Set level ' + L.n;
    const ons = changes.filter((k) => wantOf(L)[k]).map((k) => NAMES[k]), offs = changes.filter((k) => !wantOf(L)[k]).map((k) => NAMES[k]);
    levelsNote.textContent = (at === null ? 'Now: custom. The switches below do not match a level. ' : 'Now: level ' + at + ', ' + LEVELS[at].name + '. ')
      + (L && changes.length ? 'Set level ' + L.n + ' will' + (ons.length ? ' turn on ' + ons.join(', ') : '') + (ons.length && offs.length ? ', and' : '') + (offs.length ? ' turn off ' + offs.join(', ') : '') + '.'
        + (needsLead ? ' First make a session the Lead: open it in the Claude Code panel and press Make this the Lead.' : '')
        + (L.want.autopilot && !now.autopilot ? ' Autopilot will start ' + (apOnly.value.trim() ? 'only ' + apOnly.value.trim() : 'every Ready ticket that a person approved') + '.' : '') : '');
  }
  const settingOf = (name) => { const x = trust.settings && trust.settings.find((v) => v.name === name); return x ? x.value : null; };
  const settingInputs = new Map();
  let settingsDrawnFor = '';
  async function saveSettings(body) {
    const r = await api('', body, '/settings');
    if (!r.ok) tell('Could not change the setting: ' + (r.message || 'the relay did not answer.'), 'off');
    else if (r.changed.length) tell('Saved. The relay uses the new value now. No restart is necessary.', '');
    drawSettings(r.ok ? r : await api('', undefined, '/settings'));
  }
  const notFound = (s) => s.name + ' (repo skill, not found in this checkout)';
  function skillsText(x) {
    const list = x.skills || [], missing = list.filter((s) => !s.installed), have = list.filter((s) => s.installed), manual = list.filter((s) => s.manual);
    return (have.length ? ' · installed: ' + have.map((s) => s.name).join(', ') : '') + (missing.length ? ' · missing: ' + missing.map((s) => s.repo ? notFound(s) : s.name).join(', ') + ' (the brief leaves them out)' : '') +
      (manual.length ? ' · read from its file: ' + manual.map((s) => s.name).join(', ') : '');
  }
  const stepState = (k) => !k ? '' : !k.installed ? 'left out of the brief: ' + (k.repo ? 'repo skill, not found in this checkout' : 'not installed here') : k.manual ? 'read from its file' : 'installed';
  function drawSteps(c, x) {
    if (c.steps.contains(document.activeElement)) return;
    const who = x.label.replace(': skill steps', '');
    const field = (label, value, i, key, cls) => {
      const input = document.createElement('input');
      input.type = 'text'; input.className = cls; input.spellcheck = false; input.autocomplete = 'off'; input.value = value || '';
      input.setAttribute('aria-label', who + ': step ' + (i + 1) + ' ' + label);
      input.addEventListener('change', () => { const now = JSON.parse(JSON.stringify(settingOf(x.name))); now[i][key] = input.value.trim(); saveSettings({ values: { [x.name]: now } }); });
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } });
      return input;
    };
    c.steps.replaceChildren(...(x.value || []).map((st, i) => {
      const li = document.createElement('div'), k = (x.skills || [])[i], head = document.createElement('small'), state = document.createElement('small');
      li.className = 'set-step'; li.dataset.left = k && !k.installed ? 'true' : 'false';
      head.textContent = (st.start ? 'Starts the session' : 'Step ' + (i + 1)) + (st.optional ? ' (only when also an extra skill)' : '') + ': ';
      state.className = 'set-step-state'; state.textContent = stepState(k);
      li.append(head, field('skill', st.skill, i, 'skill', 'set-text'), ' ', state, document.createElement('br'),
        'when ', field('when', st.when, i, 'when', 'set-text'), ' why ', field('why', st.why, i, 'why', 'set-text'));
      return li;
    }));
  }
  function fromText(x) { return x.from === 'page' ? 'set here' + (x.env ? ' (replaces ' + x.env + ')' : '') : x.from === 'env' ? 'from ' + x.env + ' at startup' : 'default'; }
  function settingControl(x) {
    const input = document.createElement('input'), label = document.createElement('label'), from = document.createElement('small'), reset = document.createElement('button');
    reset.type = 'button'; reset.className = 'btn set-reset'; reset.textContent = 'Reset';
    reset.addEventListener('click', () => saveSettings({ reset: [x.name] }));
    if (x.kind === 'bool') {
      input.type = 'checkbox'; input.style.flex = 'none';
      input.addEventListener('change', () => saveSettings({ values: { [x.name]: input.checked } }));
      label.append(input, ' ' + x.label);
    } else if (x.kind === 'info') {
      const copy = document.createElement('button'), warn = document.createElement('small');
      input.type = 'text'; input.className = 'set-text'; input.readOnly = true; input.spellcheck = false;
      input.setAttribute('aria-label', x.label);
      copy.type = 'button'; copy.className = 'btn set-copy'; copy.textContent = 'Copy';
      copy.addEventListener('click', () => { if (!navigator.clipboard) { input.select(); copy.textContent = 'Press Ctrl+C'; return; } navigator.clipboard.writeText(input.value).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Not copied'; }); });
      warn.className = 'set-warn'; warn.hidden = true; warn.setAttribute('role', 'status');
      label.append(x.label + ' ', input, ' ', copy);
      from.className = 'set-from';
      settingInputs.set(x.name, { input, from, reset, warn });
      return [label, warn, from];
    } else if (x.kind === 'secret') {
      input.type = 'password'; input.className = 'set-text'; input.spellcheck = false; input.autocomplete = 'new-password';
      input.placeholder = x.set ? 'set, hidden: type a new one to replace it' : 'not set';
      input.setAttribute('aria-label', x.label);
      input.addEventListener('change', () => { const v = input.value.trim(); input.value = ''; if (v) saveSettings({ values: { [x.name]: v } }); });
      label.append(x.label + ' ', input);
    } else if (x.kind === 'text' || x.kind === 'skills') {
      input.type = 'text'; input.className = 'set-text'; input.spellcheck = false; input.autocomplete = 'off';
      input.placeholder = x.kind === 'text' ? 'your default' : 'no extra skills';
      if (x.kind === 'text') input.setAttribute('list', 'set-models');
      input.setAttribute('aria-label', x.label);
      const commit = () => { const v = input.value.trim(); if (v !== settingOf(x.name)) saveSettings({ values: { [x.name]: v } }); };
      input.addEventListener('change', commit);
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } });
      label.append(x.label + ' ', input);
    } else {
      input.type = 'number'; input.min = String(x.min); input.max = String(x.max); input.step = '1'; input.className = 'set-num';
      input.setAttribute('aria-label', x.label + ', in ' + x.unit);
      const commit = () => { const v = Number(input.value); if (input.value !== '' && v !== x.value) saveSettings({ values: { [x.name]: v } }); };
      input.addEventListener('change', commit);
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } });
      label.append(x.label + ' ', input, ' ' + x.unit);
    }
    from.className = 'set-from';
    if (x.kind === 'steps') {
      const steps = document.createElement('div');
      steps.className = 'set-steps'; steps.setAttribute('role', 'group'); steps.setAttribute('aria-label', x.label);
      settingInputs.set(x.name, { input: steps, from, reset, steps });
      label.append(x.label);
      return [label, steps, from, reset];
    }
    settingInputs.set(x.name, { input, from, reset });
    if (x.kind !== 'skills') return [label, from, reset];
    const coded = document.createElement('ul');
    coded.className = 'set-coded';
    coded.setAttribute('aria-label', x.label.replace(': extra skills', ': coded skills'));
    settingInputs.get(x.name).coded = coded;
    return [coded, label, from, reset];
  }
  function drawSettings(r) {
    if (!r || !r.ok) return;
    trust.settings = r.settings;
    const shape = r.settings.map((x) => x.name).join();
    if (shape !== settingsDrawnFor) {
      settingsDrawnFor = shape; settingInputs.clear();
      for (const e of document.querySelectorAll('#settings [id^="set-cfg-"]')) e.textContent = '';
      const models = document.createElement('datalist'); models.id = 'set-models';
      for (const m of ['opus', 'sonnet', 'haiku']) { const o = document.createElement('option'); o.value = m; models.append(o); }
      $('set-cfg-roles').append(models);
      for (const x of r.settings) {
        if (!$('set-cfg-' + x.tab) || x.kind === 'whys') continue;
        const made = settingRow('set-cfg-' + x.tab, settingControl(x), x.what);
        settingInputs.get(x.name).row = made.row;
      }
    }
    for (const x of r.settings) {
      const c = settingInputs.get(x.name);
      if (!c) continue;
      if (c.steps) drawSteps(c, x);
      else if (x.kind === 'bool') c.input.checked = !!x.value;
      else if (x.kind === 'info') { c.input.value = String(x.value); c.warn.textContent = x.warning || ''; c.warn.hidden = !x.warning; }
      else if (x.kind === 'secret') c.input.placeholder = x.set ? 'set, hidden: type a new one to replace it' : 'not set';
      else if (document.activeElement !== c.input) c.input.value = String(x.value);
      c.from.textContent = fromText(x) + (x.kind === 'skills' ? skillsText(x) : x.kind === 'bool' || x.kind === 'text' || x.kind === 'secret' || x.kind === 'steps' || x.kind === 'info' ? '' : ' · ' + x.min + ' to ' + x.max + (x.from === 'default' ? '' : ' · default ' + x.def))
        + (x.name === 'leadReviews' && !x.value && trust.autopilot && trust.autopilot.on ? ' · on while Autopilot runs' : '');
      c.reset.hidden = x.from !== 'page';
      if (x.kind === 'info') continue;
      if (c.coded) c.coded.replaceChildren(...(x.coded || []).map((k) => { const li = document.createElement('li'); li.textContent = k.installed ? k.name + (k.manual ? ' (read from its file)' : '') : k.repo ? notFound(k) : k.name + ' (missing, the brief leaves it out)'; return li; }));
      markRow(c.row, JSON.stringify(x.value) !== JSON.stringify(x.def));
    }
    drawLevels();
  }
  const syncSettings = () => Promise.all([api('', undefined, '/settings').then(drawSettings), api('', undefined, '/shadow').then(drawBars), api('', undefined, '/manager').then((m) => {
    const last = m && m.ok && Array.isArray(m.lowered) ? m.lowered[m.lowered.length - 1] : null;
    brakeNote.textContent = last ? 'The manager lowered the trust level on ' + new Date(last.at).toLocaleString() + ': ' + last.said : '';
    brakeNote.hidden = !last;
  })]);

  levelsApply.addEventListener('click', async () => {
    const L = LEVELS[trust.pick !== null ? trust.pick : -1], now = switchesNow();
    if (!L || !now || trust.busy) return;
    trust.busy = true; drawLevels();
    const want = wantOf(L);
    const order = ['exhibit', 'autopilot', 'starts', 'merge', 'stops', 'board', 'again', 'auto'], steps = [...order.filter((k) => now[k] && !want[k]), ...order.slice().reverse().filter((k) => !now[k] && want[k])];
    let failed = null;
    const leadAtPress = boardTerm ? boardTerm.id : null;
    for (const k of steps) {
      const on = want[k];
      if (on && ['board', 'merge', 'starts'].includes(k) && !leadAtPress) { failed = NAMES[k] + ': no session is the Lead.'; break; }
      const r = k === 'auto' || k === 'again' ? await api('', { [k]: on }, '/reviews')
        : k === 'autopilot' ? await api('', on ? { on: true, only: apOnly.value } : { on: false }, '/autopilot')
          : k === 'stops' ? await api('', { values: { leadStops: on } }, '/settings')
          : k === 'exhibit' ? await api('', { values: { autopilotExhibit: on } }, '/settings')
          : k === 'starts' ? await api('/lead', on ? { terminal: leadAtPress, lead: true, starts: Number(startsPick.value), total: Number(totalPick.value) } : { starts: 0 })
            : await api('/lead', { terminal: leadAtPress, lead: true, [k]: on });
      if (!r.ok) { failed = NAMES[k] + ': ' + (r.message || 'the relay did not answer.'); break; }
      if (k === 'board' && !on) boardHolder = null;
      if (k === 'merge' && !on) mergeHolder = null;
      if (k === 'starts' && !on) startsHolder = null;
    }
    trust.busy = false; trust.pick = null;
    await sync();
    await Promise.all([syncReviews(), syncAutopilot(), syncSettings()]);
    const got = levelNow(switchesNow());
    if (!failed && got !== L.n) failed = 'The relay took each step, but the switches now match ' + (got === null ? 'no level' : 'level ' + got) + '. Check the switches below.';
    tell(failed ? 'Level ' + L.n + ' is not fully set. ' + failed : 'Trust level ' + L.n + ', ' + L.name + ', is set.', failed ? 'off' : '');
  });

  const autoLabel = document.createElement('label'), autoBox = document.createElement('input');
  autoBox.type = 'checkbox'; autoBox.style.flex = 'none'; autoBox.disabled = true;
  autoBox.addEventListener('change', () => setReviews({ auto: autoBox.checked }));
  autoLabel.append(autoBox, ' Review PRs automatically');
  const autoRow = settingRow('set-reviews', [autoLabel], 'When a session opens a PR, the relay starts a reviewer. The reviewer reads the PR, posts its findings and leaves its desk. Off: no reviewer starts until you press Get a review. But if Review again after each push is on, a PR that had a review still gets follow-up reviews.');
  const againLabel = document.createElement('label'), againBox = document.createElement('input');
  againBox.type = 'checkbox'; againBox.style.flex = 'none'; againBox.disabled = true;
  againBox.addEventListener('change', () => setReviews({ again: againBox.checked }));
  againLabel.append(againBox, ' Review again after each push');
  const againRow = settingRow('set-reviews', [againLabel], '');
  standard.push([autoRow.row, () => !!trust.reviews && !trust.reviews.auto], [againRow.row, () => !!trust.reviews && trust.reviews.again]);
  let reviewsSet = 0;
  async function setReviews(body) {
    reviewsSet++;
    const r = await api('', body, '/reviews');
    reviewsSet--;
    if (!r.ok) tell('Could not change the automatic reviews: ' + (r.message || 'the relay did not answer.'), 'off');
    drawReviews(r.ok ? r : await api('', undefined, '/reviews'));
  }
  let newsSeen = null;
  function drawReviews(r) {
    if (!r.ok) return;
    trust.reviews = r; drawLevels();
    autoBox.disabled = againBox.disabled = false;
    if (!reviewsSet) { autoBox.checked = r.auto; againBox.checked = r.again; }
    againRow.what.textContent = 'When a Dev pushes to a PR that had a review, the relay starts a follow-up review after the Dev\'s turn ends. It reviews only the new commits, and is told only the earlier blocking and fix-now findings. Each PR gets at most ' + r.max + ' automatic reviews, the first one included, so the loop always stops. After that, press Get a review. Autopilot\'s PRs get follow-up reviews also when this is off.';
    summaryOn.reviews = r.auto || r.again;
    summary.reviews = 'Reviews: ' + (r.auto ? (r.again ? 'auto, again' : 'auto') : (r.again ? 'by hand, again' : 'by hand'));
    drawSummary();
    const ids = (r.news || []).map((n) => n.at + ' ' + n.seq), fresh = newsSeen ? (r.news || []).filter((n, i) => !newsSeen.has(ids[i])) : [];
    newsSeen = new Set(ids);
    const last = fresh[fresh.length - 1];
    if (!last) return;
    const w = last.terminal && workerOf(last.terminal);
    tell(w ? last.text.replace(/^A reviewer/, w.name) : last.text, last.state);
  }
  const syncReviews = () => api('', undefined, '/reviews').then(drawReviews);

  const apLabel = document.createElement('label'), apBox = document.createElement('input'), apOnly = document.createElement('input'), apSays = document.createElement('span');
  apBox.type = 'checkbox'; apBox.style.flex = 'none'; apBox.disabled = true;
  apOnly.type = 'text'; apOnly.placeholder = 'only T-12, flaky (or all Ready)'; apOnly.size = 20; apOnly.setAttribute('aria-label', 'Autopilot starts only these tickets and labels');
  apSays.setAttribute('aria-live', 'polite');
  apLabel.append(apBox, ' Autopilot');
  const apRow = settingRow('set-autopilot', [apLabel], '');
  standard.push([apRow.row, () => !!trust.autopilot && trust.autopilot.on]);
  apSays.className = 'set-now';
  apRow.what.after(apSays);
  settingRow('set-autopilot', [apOnly], 'Type the tickets that Autopilot may start, like T-12, T-15, or labels, like flaky, or both. A label lets in every ticket that has it, also one you label while Autopilot runs. Leave it empty to let it start every Ready ticket that a person approved, in Board order. Type the list before you turn Autopilot on. You cannot change it while Autopilot is on. When you turn Autopilot off, the list is cleared.');
  let apSet = 0;
  apBox.addEventListener('change', async () => {
    apSet++;
    const r = await api('', apBox.checked ? { on: true, only: apOnly.value } : { on: false }, '/autopilot');
    apSet--;
    if (!r.ok) tell('Could not change Autopilot: ' + (r.message || 'the relay did not answer.'), 'off');
    else tell(r.on ? 'Autopilot is on' + (r.only ? ' for ' + r.only.join(', ') : ' for every Ready ticket a person approved') + '. It starts, reviews, merges and moves cards by itself.' : 'Autopilot is off. Work under way stays where it is.', r.on ? '' : 'off');
    drawAutopilot(r.ok ? r : await api('', undefined, '/autopilot'));
  });
  const OUTCOMES = ['success', 'flawed', 'blocked', 'manual', 'open'];
  const countsOf = (o) => OUTCOMES.filter((k) => o[k]).map((k) => o[k] + ' ' + k).join(', ');
  function runsLine(x) {
    const d = x && x.today;
    if (!d || !d.runs) return '';
    const kinds = Object.entries(d.byKind).map(([k, o]) => k + ': ' + countsOf(o)).join('; ');
    return 'runs started today: ' + countsOf(d.byOutcome) + ' (' + kinds + ')' + (d.medianStartToMergeMinutes === null ? '' : ', median ' + d.medianStartToMergeMinutes + ' min from start to merge');
  }
  function drawAutopilot(r) {
    if (!r.ok) return;
    trust.autopilot = r;
    if (trust.settings) drawSettings({ ok: true, settings: trust.settings }); else drawLevels();
    apBox.disabled = false;
    if (!apSet) { apBox.checked = r.on; if (document.activeElement !== apOnly) apOnly.value = (r.only || []).join(', '); }
    apOnly.disabled = r.on;
    const now = (r.prs || []).filter((p) => p.state !== 'done').map((p) => (p.ticket || p.pr.split('/').pop()) + ': ' + (p.why || p.act || ''));
    apSays.textContent = [r.on ? ([...now, r.idle].filter(Boolean).join(' · ') || 'Starting the next ticket.') + ' · merged today: ' + r.mergedToday + ' of ' + r.maxMerges : '', runsLine(r.runs)].filter(Boolean).join(' · ');
    apRow.what.textContent = 'The relay starts the next approved Ready ticket, one at a time. Each push to its PR gets a review, and the findings go to the Dev. When the review says merge and all checks pass, the relay merges the PR and starts the next ticket. After ' + r.maxRounds + ' review rounds that still ask for fixes, the task goes to Waiting on you. It merges at most ' + r.maxMerges + ' PRs a day. It never merges a change to CLAUDE.md or the constitution. It needs Review PRs automatically on. When you turn it off, work already started stays where it is.';
    tellReady(r.prs || []);
    summaryOn.autopilot = !!r.on;
    summary.autopilot = r.on ? 'Autopilot on' + (r.only && r.only.length ? ' for ' + r.only.join(', ') : '') : 'Autopilot off';
    drawSummary();
  }
  let readySeen = null;
  function tellReady(prs) {
    if (!readySeen) { try { readySeen = new Set(JSON.parse(store(localStorage, 'office.readySeen') || '[]')); } catch (e) { readySeen = new Set(); } }
    const fresh = prs.filter((p) => p.ready && p.state !== 'done' && !readySeen.has(p.pr + ' ' + p.ready));
    if (!fresh.length) return;
    for (const p of fresh) readySeen.add(p.pr + ' ' + p.ready);
    store(localStorage, 'office.readySeen', JSON.stringify([...readySeen].slice(-50)));
    const p = fresh[fresh.length - 1];
    tell((p.ticket ? p.ticket + ', ' : '') + 'PR #' + p.pr.split('/').pop() + ': ' + p.why, '');
  }
  const syncAutopilot = () => api('', undefined, '/autopilot').then(drawAutopilot);
  if (window.run) window.run.on('hook', (e) => {
    if (e.prUrl && PR_URL.test(e.prUrl) && e.session) openedPr.set(sessionKey(e.session), e.prUrl);
  });

  const useFolderLabel = document.createElement('label'), useFolder = document.createElement('input');
  useFolder.type = 'checkbox'; useFolder.style.flex = 'none';
  useFolderLabel.title = 'In a git repo each worker gets their own checkout and branch. Tick this to work in the folder itself.';
  useFolderLabel.append(useFolder, ' Use this folder');
  startBtn.before(useFolderLabel);
  const notes = $('office-notes');
  const leftovers = document.createElement('div');
  notes.append(leftovers);
  let leftoversDrawn = '', lastLeftovers = [];
  function leftoverButton(text, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = text; b.addEventListener('click', fn); return b; }
  async function cleanOne(c) {
    let r = await api('/' + c.id + '/clean', { ignored: [] }, '/checkouts'), sent = 0;
    while (r.error === 'ignored' && sent < 2) { sent++; r = await api('/' + c.id + '/clean', { ignored: r.ignored }, '/checkouts'); r.deleted = true; }
    return r;
  }
  async function cleanLeftover(c) {
    const r = await cleanOne(c);
    tell(r.ok ? 'Removed ' + home(c.path) + '.' + (r.branches.length ? ' Still there: ' + r.branches.join(', ') + '.' : '') : r.message, r.ok ? '' : 'off');
    drawLeftovers(lastLeftovers);
    syncLeftovers();
  }
  let cleaningAll = false;
  const leftoverPile = (list) => list.filter((c) => !c.running);
  async function cleanAllLeftovers() {
    const list = leftoverPile(lastLeftovers);
    cleaningAll = true; drawLeftovers(lastLeftovers);
    let removed = 0, withIgnored = 0;
    const failed = [];
    for (const c of list) {
      const r = await cleanOne(c);
      if (r.ok) { removed++; if (r.deleted) withIgnored++; } else failed.push(home(c.path) + ' (' + r.message + ')');
    }
    cleaningAll = false;
    tell(pileLine(removed, 'checkout', withIgnored, failed), failed.length ? 'off' : '');
    drawLeftovers(lastLeftovers);
    syncLeftovers();
  }
  function pileLine(removed, noun, withIgnored, failed) {
    return 'Clean up all removed ' + removed + ' ' + noun + (removed === 1 ? '' : 's') + (withIgnored ? ', ' + withIgnored + ' of them with files git ignores' : '') + '.' +
      (failed.length ? ' Could not clean up: ' + failed.join('; ') + '.' : '');
  }
  function allRow(text, button) { const row = document.createElement('div'), label = document.createElement('span'); row.className = 'cc-ask'; label.textContent = text; row.append(label, button); return row; }
  function drawLeftovers(list) {
    lastLeftovers = list;
    const waiting = list.filter((c) => !c.running), text = JSON.stringify([waiting, cleaningAll]);
    if (text === leftoversDrawn) return;
    leftoversDrawn = text;
    leftovers.textContent = '';
    const pile = leftoverPile(list);
    if (pile.length > 1) {
      const all = leftoverButton(cleaningAll ? 'Cleaning up…' : 'Clean up all', cleanAllLeftovers);
      all.disabled = cleaningAll;
      leftovers.append(allRow(pile.length + ' checkouts with nobody in them.', all));
    }
    for (const c of waiting) {
      const row = document.createElement('div'), label = document.createElement('span');
      row.className = 'cc-ask';
      label.textContent = 'Checkout' + (c.owner ? ' for ' + c.owner : '') + ' with nobody in it: ' + home(c.path) + (c.branch ? ' on ' + c.branch : '') + (c.left ? '. ' + c.left : '');
      const one = leftoverButton('Clean up', () => cleanLeftover(c));
      one.disabled = cleaningAll;
      row.append(label, one);
      leftovers.append(row);
    }
  }
  const failedBox = document.createElement('div');
  leftovers.before(failedBox);
  let failedDrawn = '';
  function drawFailed(list) {
    const text = JSON.stringify(list || []);
    if (text === failedDrawn) return;
    failedDrawn = text; failedBox.textContent = '';
    for (const f of list || []) {
      const row = document.createElement('div'), label = document.createElement('span');
      row.className = 'cc-ask';
      label.textContent = 'Could not come back after the restart: ' + (f.title || home(f.cwd)) + ' · session ' + f.sessionId + ' in ' + home(f.cwd) + ' (' + f.why + '). The next start tries again.';
      const resume = f.task
        ? () => api('/' + f.task + '/resume', { cols: term.cols, rows: term.rows }, '/tasks').then((r) => {
          if (!r.ok) { tell(r.message, 'off'); return null; }
          return api('/failed', { sessionId: f.sessionId }).then((x) => { if (x.ok) drawFailed(x.failed); });
        })
        : () => { cwdIn.value = home(f.cwd); resumeIn.value = f.sessionId; startBtn.focus(); };
      row.append(label, leftoverButton(f.task ? 'Bring back' : 'Resume', resume),
        leftoverButton('Forget', () => api('/failed', { sessionId: f.sessionId }).then((r) => { if (r.ok) drawFailed(r.failed); })));
      failedBox.append(row);
    }
  }
  function syncLeftovers() { return api('', undefined, '/checkouts').then((r) => { if (r.ok) drawLeftovers(r.checkouts); }); }

  const finishedBox = document.createElement('div');
  leftovers.before(finishedBox);
  const names = new Map();
  const seen = new Set(JSON.parse(store(localStorage, 'office.finishedSeen') || '[]'));
  let finishedDrawn = '';
  const GITHUB = /^https:\/\/github\.com\//;
  function drawFinished(list) {
    const shown = (list || []).filter((f) => !seen.has(f.id + f.at)), text = JSON.stringify(shown);
    if (text === finishedDrawn) return;
    finishedDrawn = text;
    finishedBox.textContent = '';
    const see = (fs) => { for (const f of fs) seen.add(f.id + f.at); store(localStorage, 'office.finishedSeen', JSON.stringify([...seen].slice(-50))); drawFinished(list); };
    if (shown.length > 1) finishedBox.append(allRow(shown.length + ' reviews finished.', leftoverButton('OK all', () => see(shown))));
    for (const f of shown) {
      const row = document.createElement('div'), label = document.createElement('span'), link = document.createElement('a');
      row.className = 'cc-ask';
      const what = f.kind === 'comment' ? 'their comment' : f.kind === 'approve' ? 'their approval' : f.kind === 'request-changes' ? 'the changes they asked for' : 'their review';
      label.textContent = (names.get(f.id) || 'A reviewer') + ' finished ' + (f.title || 'a review') + ', posted ' + what + ' and gave their desk back. ';
      link.textContent = f.url && f.url.includes('#issuecomment-') ? 'See the comment' : 'See the PR';
      if (GITHUB.test(f.url || '')) { link.href = f.url; link.target = '_blank'; link.rel = 'noopener'; label.append(link); }
      row.append(label, leftoverButton('OK', () => see([f])));
      finishedBox.append(row);
    }
  }

  function drawHookCheckout(c) {
    const box = $('cc-hooks-warn'), bad = !!(c && c.installed && !c.match && c.fix);
    box.hidden = !bad;
    if (!bad) return;
    $('cc-hooks-from').textContent = (c.from || []).join(', ');
    $('cc-hooks-fix').textContent = c.fix;
  }

  let terms = [];
  function sync() {
    return api('').then((r) => {
      if (r.ok && r.enabled) {
        terms = r.terminals || [];
        syncLeftovers();
        for (const t of r.terminals) { const w = workerOf(t.id), name = t.who || (w && w.name); if (name) names.set(t.id, name); }
        drawFinished(r.finished);
        drawFailed(r.failed);
        syncReviews();
        syncAutopilot();
        syncSettings();
        drawHookCheckout(r.hookCheckout);
      }
      if (r.ok && r.enabled && window.run) return window.run.do({ action: 'sessions', list: r.terminals, source: 'terminal' }).then(() => { show(); drawLeadButtons(r); offerLead(r.restore); return r; });
      return r;
    });
  }

  const leadBtn = document.createElement('button');
  leadBtn.type = 'button'; leadBtn.className = 'btn'; leadBtn.id = 'cc-make-lead'; leadBtn.hidden = true; leadBtn.textContent = 'Make this the Lead';
  stopBtn.before(leadBtn);
  let leadTerm = null;
  const leadWait = document.createElement('div');
  leadWait.className = 'cc-ask'; leadWait.id = 'cc-lead-wait'; leadWait.hidden = true;
  notes.append(leadWait);
  leadBtn.addEventListener('click', async () => {
    if (!leadTerm || !current || current.id !== leadTerm.id) return;
    const r = await api('/lead', { terminal: leadTerm.id });
    tell(r.ok ? 'This session is now the Lead. It gets the Lead\'s brief as soon as it is idle.' : r.message, r.ok ? '' : 'off');
    await sync();
  });
  const boardBtn = document.createElement('button');
  boardBtn.type = 'button'; boardBtn.className = 'btn'; boardBtn.id = 'cc-lead-board';
  const boardRow = settingRow('set-lead', [boardBtn], 'The Lead moves tasks and tickets on the Board, and accepts tickets from Triage. Off: the Lead reads the Board and tells you what to move.');
  let boardTerm = null, boardHolder = null;
  const mergeBtn = document.createElement('button');
  mergeBtn.type = 'button'; mergeBtn.className = 'btn'; mergeBtn.id = 'cc-lead-merge';
  const mergeRow = settingRow('set-lead', [mergeBtn], 'The Lead merges a PR when all of these are true: a review of the latest commit is posted, each blocking finding is fixed, all checks pass, the PR merges into main with no conflicts, and no decision is left for you. This is the merge rung (constitution, article 5). The Lead never merges a change to CLAUDE.md or the constitution. Off: the Lead does not merge. When you change this, the Lead gets its brief again.');
  let mergeHolder = null;
  const startsBox = document.createElement('span'); startsBox.id = 'cc-lead-starts';
  const startsBtn = document.createElement('button'); startsBtn.type = 'button'; startsBtn.className = 'btn';
  const startsPick = document.createElement('select'); startsPick.setAttribute('aria-label', 'The Lead starts a ticket only while fewer than this many tasks are building');
  const totalPick = document.createElement('select'); totalPick.setAttribute('aria-label', 'How many tickets the Lead may start in all before the permission turns off');
  for (const n of [1, 2, 3, 5, 10, 20]) { const o = document.createElement('option'); o.value = String(n); o.textContent = n === 1 ? '1 start in all' : n + ' starts in all'; totalPick.append(o); }
  totalPick.value = '3';
  startsBox.append(startsBtn, ' ', startsPick, ' ', totalPick);
  const startsRow = settingRow('set-lead', [startsBox], 'The Lead starts Ready tickets that you approved, one at a time. First number: it starts a ticket only while fewer tasks than this are building. Second number: how many tickets it may start in total. After its last start, this goes off. When you turn it off, work already started continues.');
  standard.push([boardRow.row, () => !!(boardTerm && boardTerm.board)], [mergeRow.row, () => !!(boardTerm && boardTerm.merge)], [startsRow.row, () => !!(boardTerm && boardTerm.starts)]);
  let startsHolder = null, startsMax = 0, lastStartSeen;
  function drawStarts(r) {
    const max = (r.wipLimit || 0) - 1;
    if (max !== startsMax) {
      startsMax = max; startsPick.textContent = '';
      for (let n = 1; n <= max; n++) { const o = document.createElement('option'); o.value = String(n); o.textContent = 'while fewer than ' + n + ' building'; startsPick.append(o); }
    }
    const holder = r.terminals.find((x) => x.starts && x.running) || null;
    startsRow.row.hidden = !boardTerm || max < 1;
    const lead = r.terminals.find((x) => x.lead && x.running), last = lead && lead.lastStart;
    const lastKey = last ? last.at + last.ticket : null;
    if (lastStartSeen !== undefined && last && lastKey !== lastStartSeen) {
      tell('The Lead started ' + last.ticket + ' · ' + last.title + '. ' + (last.left ? last.left + (last.left === 1 ? ' start' : ' starts') + ' left.' : 'That was its last start, so it can no longer start tickets.'), last.left ? '' : 'off');
      if (!last.left) startsHolder = null;
    } else if (startsHolder && !holder && r.terminals.some((x) => x.id === startsHolder && x.running)) tell('The Lead can no longer start tickets: another session was made the Lead, or it was taken back in another tab. Work it started keeps running.', 'off');
    lastStartSeen = lastKey;
    startsHolder = holder && holder.id;
    if (!boardTerm) return;
    startsBtn.textContent = boardTerm.starts ? 'Stop the Lead starting tickets' : 'Let the Lead start tickets';
    startsPick.disabled = totalPick.disabled = !!boardTerm.starts;
    if (boardTerm.starts) { startsPick.value = String(boardTerm.starts); startsBtn.title = boardTerm.startsLeft + ' starts left'; } else startsBtn.title = '';
  }
  startsBtn.addEventListener('click', async () => {
    if (!boardTerm) return;
    const r = await api('/lead', boardTerm.starts ? { starts: 0 } : { terminal: boardTerm.id, lead: true, starts: Number(startsPick.value), total: Number(totalPick.value) });
    if (r.ok && !r.starts) startsHolder = null;
    tell(r.ok ? (r.starts ? 'The Lead can now start Ready tickets you approved, one at a time, while fewer than ' + r.starts + ' are building, ' + r.startsLeft + ' in all.' : 'The Lead can no longer start tickets. Work it started keeps running.') : r.message, r.ok ? '' : 'off');
    await sync();
  });
  function drawLeadButtons(r) {
    const on = current && r.terminals.find((x) => x.id === current.id && x.running);
    leadTerm = on && !on.task && !on.role && !on.lead ? on : null;
    leadBtn.hidden = !leadTerm;
    const holder = r.terminals.find((x) => x.board && x.running) || null;
    boardTerm = r.terminals.find((x) => x.lead && x.running) || null;
    $('set-lead').hidden = !boardTerm;
    $('set-lead-who').textContent = boardTerm
      ? 'A session is the Lead. Each switch below is off until you turn it on. All of them go off when you make a different session the Lead.'
      : 'No session is the Lead. To choose one, open a session in the Claude Code panel and press Make this the Lead. Then come back here to set what it may do.';
    summaryOn.lead = !!(boardTerm && (boardTerm.board || boardTerm.merge || boardTerm.starts));
    summary.lead = boardTerm ? 'Lead: ' + ([boardTerm.board && 'board', boardTerm.merge && 'merge', boardTerm.starts && 'starts'].filter(Boolean).join(', ') || 'reads only') : 'no Lead';
    drawSummary();
    const held = r.terminals.find((x) => x.lead && x.running && x.briefHeld);
    leadWait.hidden = !held;
    if (held) leadWait.textContent = held.hooksSilent
      ? 'The Lead has not had its brief. No hooks reach this relay, so it cannot tell whether that session is at a question, and it will not type there. Run the room hooks, or give the Lead its job yourself.'
      : 'The Lead has not had its brief. It goes in once that session is idle. If its turn was interrupted, or you pressed Esc at a question, it stays out until you send any prompt and that prompt finishes, or until you run /clear.';
    if (boardHolder && !holder && r.terminals.some((x) => x.id === boardHolder && x.running)) tell('The Lead can no longer move the board: another session was made the Lead, or it was taken back in another tab.', 'off');
    boardHolder = holder && holder.id;
    if (boardTerm) boardBtn.textContent = boardTerm.board ? 'Stop the Lead moving the board' : 'Let the Lead move the board';
    const merger = r.terminals.find((x) => x.merge && x.running) || null;
    if (mergeHolder && !merger && r.terminals.some((x) => x.id === mergeHolder && x.running)) tell('The Lead can no longer merge: another session was made the Lead, or it was taken back in another tab.', 'off');
    mergeHolder = merger && merger.id;
    if (boardTerm) mergeBtn.textContent = boardTerm.merge ? 'Stop the Lead merging' : 'Let the Lead merge';
    drawStarts(r);
    drawLevels();
    drawRefresh(r.terminals.find((x) => x.lead && x.running) || null);
  }
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button'; refreshBtn.className = 'btn'; refreshBtn.id = 'cc-lead-refresh'; refreshBtn.textContent = 'Refresh the Lead';
  settingRow('set-lead', [refreshBtn], 'Use this when the Lead has run a long time and becomes slow or forgets things. The Lead writes notes about its work. Then the relay clears its conversation, and the Lead reads its notes again. It stays the Lead and keeps its permissions. The relay does the same by itself, for the Lead and the PM, when one is idle with no question up and its context has passed Refresh the Lead and the PM when idle at (Settings, Roles, 40% unless you change it; 0 turns it off).');
  const REFRESH_SAYS = { notes: 'The Lead is writing its handoff notes.', clear: 'Notes written. The Lead\'s conversation is cleared, and it gets its brief again.' };
  let refreshSaid = null, refreshNoteSeen = null;
  function drawRefresh(lead) {
    const phase = lead ? lead.refresh : null;
    refreshBtn.disabled = false;
    refreshBtn.textContent = phase ? 'Stop the refresh' : 'Refresh the Lead';
    const tired = lead && lead.tired;
    refreshBtn.title = tired ? 'The Lead has used ' + tired.percent + '% of its context: ' + tired.label + '.' : '';
    if (phase && phase !== refreshSaid) tell(REFRESH_SAYS[phase] || 'Refreshing the Lead.', 'wait');
    refreshSaid = phase;
    const note = lead && lead.refreshNote;
    if (note && note.at !== refreshNoteSeen) { if (refreshNoteSeen !== null || Date.now() - Date.parse(note.at) < 60000) tell(note.text, note.ok ? '' : 'off'); refreshNoteSeen = note.at; }
  }
  refreshBtn.addEventListener('click', async () => {
    const stopping = !!refreshSaid;
    refreshBtn.disabled = true;
    const r = await api('/lead', { refresh: !stopping });
    if (!r.ok) { refreshBtn.disabled = false; tell(r.message || 'The relay did not answer.', 'off'); return; }
    if (r.brief) tell(r.message, '');
    await sync();
  });
  boardBtn.addEventListener('click', async () => {
    if (!boardTerm) return;
    const r = await api('/lead', { terminal: boardTerm.id, lead: true, board: !boardTerm.board });
    if (r.ok && !r.board) boardHolder = null;
    tell(r.ok ? (r.board ? 'The Lead can now move tasks and tickets.' : 'The Lead can no longer move the board.') : r.message, r.ok ? '' : 'off');
    await sync();
  });
  mergeBtn.addEventListener('click', async () => {
    if (!boardTerm) return;
    const r = await api('/lead', { terminal: boardTerm.id, lead: true, merge: !boardTerm.merge });
    if (r.ok && !r.merge) mergeHolder = null;
    tell(r.ok ? (r.merge ? 'The Lead may now merge a PR that meets the merge rung\'s five conditions. It gets its brief again once it is idle.' : 'The Lead is told not to merge. It gets its brief again once it is idle.') : r.message, r.ok ? '' : 'off');
    await sync();
  });
  const RESUME_CHECK = 4000;
  const ask = document.createElement('div'), askText = document.createElement('span'), askYes = document.createElement('button'), askNo = document.createElement('button');
  ask.className = 'cc-ask'; ask.hidden = true;
  askYes.type = askNo.type = 'button'; askYes.className = 'btn primary'; askNo.className = 'btn';
  askYes.textContent = 'Bring back as the Lead'; askNo.textContent = 'Not now';
  ask.append(askText, askYes, askNo);
  notes.append(ask);
  let offer = null;
  function offerLead(lead) {
    offer = lead || null;
    if (!askYes.disabled) ask.hidden = !offer;
    const ended = { stopped: 'The Lead\'s session was stopped, so no session is the Lead now. ', ended: 'The Lead\'s session ended, so no session is the Lead now. ', crashed: 'The Lead\'s session ended with an error, so no session is the Lead now. ' };
    if (offer && !askYes.disabled) askText.textContent = (ended[offer.ended] || '') + 'Bring back the Lead\'s last session? ' + (offer.title ? offer.title + ' · ' : '') + short(offer.sessionId) + ' in ' + home(offer.cwd);
  }
  askYes.addEventListener('click', async () => {
    if (!offer) return;
    askYes.disabled = true; say('Starting', 'wait');
    const r = await api('', { cwd: offer.cwd, resume: offer.sessionId, lead: true, cols: term.cols, rows: term.rows });
    if (!r.ok) { askYes.disabled = false; say(r.message || 'Could not bring it back.', 'off'); return; }
    ask.hidden = true;
    attach(r.id); term.focus();
    await sync();
    // eslint-disable-next-line no-restricted-syntax -- the check is that no exit came within this time, so the wait is the check
    await new Promise((done) => setTimeout(done, RESUME_CHECK));
    askYes.disabled = false;
    const now = await api('');
    if (now.ok && now.terminals.some((t) => t.id === r.id && t.running)) { await api('/lead', { asked: true }); offerLead(null); await sync(); return; }
    ask.hidden = false;
    say('That session did not come back. Its conversation may be gone.', 'off');
  });
  askNo.addEventListener('click', () => { offerLead(null); api('/lead', { asked: true }); });
  window.addEventListener('office:bring-back-lead', async () => {
    if (!offer) await sync();
    if (!offer) { tell('There is no Lead to bring back now.', 'off'); return; }
    if (!askYes.disabled) askYes.click();
  });

  window.addEventListener('office:view3d', (ev) => {
    if (ev.detail !== 'frozen' || !es || !restored) return;
    flushKeys(); closeKeys(); es.close(); es = null; current = null; restored = false;
    store(sessionStorage, 'office.terminal', null); show();
    say('The 3D view is frozen, so no terminal is open. Click a worker to open its session.', '');
  });
  window.addEventListener('office:session', (ev) => {
    const id = ev.detail && ev.detail.terminal;
    if (!terms.some((t) => t.id === id && t.running)) { say('That session is not running any more.', 'off'); return; }
    attach(id); term.focus();
    const w = workerOf(id);
    if (w) window.dispatchEvent(new CustomEvent('office:pick', { detail: { who: w.id, keep: true } }));
  });
  window.addEventListener('office:pick', (ev) => {
    const w = window.run.state().workers.find((p) => p.id === ev.detail.who);
    if (!w) return;
    if (w.session && w.session.terminal) { attach(w.session.terminal); term.focus(); return; }
    if (es) return;
    say(w.session ? w.name + ' is on a session in another terminal, so it can only be watched here.' : w.name + ' is free. Add a worker to start a session.', '');
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    startBtn.disabled = true; say('Starting', 'wait');
    refit();
    const resume = resumeIn.value.trim(), size = { cols: term.cols, rows: term.rows };
    const r = await (resume || useFolder.checked ? api('', Object.assign({ cwd: cwdIn.value, resume: resume || undefined }, size)) : api('', Object.assign({ from: cwdIn.value }, size), '/checkouts'));
    startBtn.disabled = false;
    if (!r.ok) { say(r.message || 'Could not start Claude Code.', 'off'); return; }
    store(localStorage, 'office.cwd', cwdIn.value); resumeIn.value = '';
    attach(r.id); term.focus();
    await sync();
    const w = workerOf(r.id);
    if (w) window.dispatchEvent(new CustomEvent('office:pick', { detail: { who: w.id, keep: true } }));
  });
  const leadShown = () => !!(current && (current.lead || terms.some((x) => x.id === current.id && x.lead && x.running)));
  async function stopShown(lead) {
    if (!current) return;
    const was = current;
    was.stopping = true; say('Stopping', 'wait');
    const r = await api('/' + was.id + '/stop', lead ? { lead: true } : {});
    if (!r.ok) { was.stopping = false; tell(r.message || 'The relay did not answer.', 'off'); }
  }
  const stopAsk = document.createElement('div'), stopAskText = document.createElement('span');
  const stopAskYes = document.createElement('button'), stopAskRefresh = document.createElement('button'), stopAskNo = document.createElement('button');
  stopAsk.className = 'cc-ask'; stopAsk.id = 'cc-stop-lead'; stopAsk.hidden = true; stopAsk.setAttribute('role', 'alertdialog');
  stopAskYes.type = stopAskRefresh.type = stopAskNo.type = 'button';
  stopAskYes.className = 'btn'; stopAskRefresh.className = 'btn primary'; stopAskNo.className = 'btn';
  stopAskYes.textContent = 'Stop the Lead'; stopAskRefresh.textContent = 'Refresh the Lead instead'; stopAskNo.textContent = 'Keep it running';
  stopAskText.textContent = 'This session is the Lead. A stop loses its turn in progress, and no session is the Lead until you bring it back. Its handoff notes are kept. To get it back, press Bring back as the Lead. If the Lead is slow or forgets things, Refresh the Lead instead: it writes its notes, starts a clean conversation, and stays the Lead.';
  stopAsk.append(stopAskText, stopAskYes, stopAskRefresh, stopAskNo);
  notes.append(stopAsk);
  stopBtn.addEventListener('click', () => {
    if (!current) return;
    if (leadShown()) { stopAsk.hidden = false; stopAskNo.focus(); return; }
    stopShown(false);
  });
  stopAskYes.addEventListener('click', () => { stopAsk.hidden = true; if (leadShown()) stopShown(true); });
  stopAskNo.addEventListener('click', () => { stopAsk.hidden = true; });
  stopAskRefresh.addEventListener('click', async () => {
    stopAsk.hidden = true;
    const r = await api('/lead', { refresh: true });
    tell(r.ok ? 'Refreshing the Lead. It stays the Lead.' : r.message || 'The relay did not answer.', r.ok ? 'wait' : 'off');
    await sync();
  });
  box.addEventListener('click', () => term.focus());

  sync().then((r) => {
    if (r.status === 403) { off(r.message + ' Open the room at http://localhost.'); return; }
    if (r.status === 401) { off('This page\'s key is not the relay\'s key, so nothing on this page reaches the relay. See the note under the room bar.'); $('key-warn').hidden = false; return; }
    if (!r.ok) { off(r.message || 'The relay did not answer.'); return; }
    if (!r.enabled) { off(r.message); return; }
    note.hidden = true;
    if (r.cwd) cwdIn.value = home(r.cwd);
    const running = r.terminals.filter((t) => t.running), saved = store(sessionStorage, 'office.terminal');
    const lastSession = store(sessionStorage, 'office.session');
    const open = running.find((t) => t.id === saved) || running.find((t) => lastSession && t.sessionId === lastSession) || running[running.length - 1];
    if (open && window.officeView3d && window.officeView3d.mode() === 'frozen') say('The 3D view is frozen, so no terminal is open. Click a worker to open its session.', '');
    else if (open) attach(open.id, true);
    else {
      say('Ready. Pick a folder and add a worker.', '');
      term.write('\x1b[2mPick a folder, then press Add worker. Each session gets its own person in the room above. Click a person to see their session here.\x1b[0m\r\n');
    }
    window.pollEvery(sync, 2000);
  });
})();
