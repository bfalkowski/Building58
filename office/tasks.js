// The Tasks panel: new tasks, and every task with its state, worker, branch and PR. The relay
// keeps them (relay/tasks.ts). Click a task to see its worker. Each task also goes on the board
// on the brick wall, through the "tasks" action. Until the first list comes, the panel shows Loading (shared/loading.js). If
// the first list fails, the panel says so with what to do, and the next good list clears the words.
(function () {
  'use strict';
  const $ = window.byId;
  const section = $('tasks'), rows = $('task-rows'), form = $('task-form'), note = $('task-note');
  const params = new URLSearchParams(location.search);
  const channel = params.get('channel');
  if (!section) return;
  if (!channel) { section.hidden = true; return; }
  window.Loading.show(rows);
  let answered = false;

  const LABEL = { building: 'Building', in_review: 'In review', queued: 'Queued', changes_requested: 'Changes requested', waiting_on_you: 'Waiting on you', done: 'Done' };
  const url = (p) => location.origin + '/channels/' + encodeURIComponent(channel) + '/tasks' + p;
  function api(p, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    return fetch(url(p), opt).then((r) => r.text().then((t) => { try { return JSON.parse(t); } catch (e) { return { ok: false, message: 'The relay answered with a page, not JSON (' + r.status + '). On the public page your sign-in may have run out: reload it.' }; } }), () => ({ ok: false, message: 'The relay did not answer.' }));
  }
  const say = (text, bad) => { note.textContent = text || ''; note.dataset.bad = bad ? '1' : ''; };
  const repoIn = $('task-repo');
  function storedRepo() { try { return localStorage.getItem('office.taskRepo') || ''; } catch (e) { return repoIn.value; } }
  repoIn.value = storedRepo();
  function remember(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function workerOf(task) {
    if (!task.worker || !window.run) return null;
    return window.run.state().workers.find((w) => w.session && w.session.terminal === task.worker.terminal) || null;
  }
  let lastDrawn = '', lastTasks = [], selectFocusAt = 0, deskNames = [];
  const SELECT_HOLD = 15000;
  rows.addEventListener('focusin', (ev) => { if (ev.target instanceof HTMLSelectElement) selectFocusAt = Date.now(); });
  function draw(tasks) {
    const el = document.activeElement;
    if (el && el.tagName === 'SELECT' && el.closest('#task-rows') && Date.now() - selectFocusAt < SELECT_HOLD) return;
    lastTasks = tasks;
    const text = JSON.stringify([tasks, cleaningAll, deskNames]);
    if (text === lastDrawn) return;
    lastDrawn = text;
    rows.textContent = '';
    if (!tasks.length) { const li = document.createElement('li'); li.className = 'task-empty'; li.textContent = 'No tasks yet.'; rows.append(li); return; }
    const pile = cleanPile(tasks);
    if (pile.length > 1) {
      const li = document.createElement('li'), label = document.createElement('span'), all = button(cleaningAll ? 'Cleaning up…' : 'Clean up all', cleanAll);
      li.className = 'task-all'; label.textContent = pile.length + ' done tasks with no worker.'; all.disabled = cleaningAll;
      li.append(label, all); rows.append(li);
    }
    for (const task of tasks) {
      const li = document.createElement('li'); li.dataset.state = task.state;
      const main = document.createElement('button'); main.type = 'button'; main.className = 'task-main';
      const w = workerOf(task);
      const title = document.createElement('b'); title.textContent = task.title;
      const meta = document.createElement('small');
      meta.textContent = (w ? w.name + ' · ' + w.status : 'no worker') + ' · ' + task.branch + (task.desk && task.desk.name ? ' · desk ' + task.desk.name : '') + (task.round ? ' · round ' + task.round : '') + (task.briefed === false ? ' · brief not in yet' : '');
      main.append(title, meta);
      const review = reviewLine(task);
      if (review) { const r = document.createElement('small'); r.className = 'task-review'; r.textContent = review; main.append(r); }
      main.title = w ? 'Show ' + w.name + "'s session" : 'This task has no worker right now';
      main.addEventListener('click', () => { main.blur(); if (w) window.dispatchEvent(new CustomEvent('office:pick', { detail: { who: w.id, keep: true } })); });
      li.append(main);
      if (task.pr && /^https:\/\/github\.com\//.test(task.pr)) {
        const a = document.createElement('a'); a.href = task.pr; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'PR #' + task.pr.split('/').pop(); li.append(a);
      }
      const sel = document.createElement('select'); sel.setAttribute('aria-label', 'State of ' + task.title);
      Object.keys(LABEL).forEach((s) => { const o = document.createElement('option'); o.value = s; o.textContent = LABEL[s]; o.selected = s === task.state; sel.append(o); });
      sel.addEventListener('change', async () => { const r = await api('/' + task.id + '/move', { to: sel.value }); sel.blur(); if (!r.ok) { say(r.message, true); lastDrawn = ''; } refresh(); });
      li.append(sel);
      if (deskNames.length > 1 && task.state !== 'done') {
        const dk = document.createElement('select'); dk.setAttribute('aria-label', 'Desk of ' + task.title); dk.className = 'task-desk';
        const at = task.desk && task.desk.name ? task.desk.name : 'general';
        (deskNames.includes(at) ? deskNames : [at, ...deskNames]).forEach((n) => { const o = document.createElement('option'); o.value = n; o.textContent = 'Desk ' + n; o.selected = n === at; dk.append(o); });
        dk.addEventListener('change', async () => { const r = await api('/' + task.id + '/desk', { desk: dk.value }); dk.blur(); if (!r.ok) say(r.message, true); lastDrawn = ''; refresh(); });
        li.append(dk);
      }
      if (!task.worker && task.state !== 'done') li.append(button('Bring back', () => act(task, 'resume')));
      if (task.state === 'done' && !task.worker) { const one = button('Clean up', () => clean(task)); one.disabled = cleaningAll; li.append(one); }
      rows.append(li);
    }
  }
  function reviewLine(task) {
    const p = task.pipeline;
    if (p && p.waits) return 'Waiting on the pipeline, not on ' + (task.state === 'in_review' ? 'a review' : 'you') + ': ' + (p.state === 'red' ? 'a check failed.' : 'checks are running.');
    const r = task.reviews;
    if (r && r.pending) return r.pending.ended || !task.worker ? 'Review waiting, Dev session has ended. Bring it back to deliver it.' : 'Review waiting until the Dev is idle';
    if (r && r.problem) return 'Cannot check the PR for comments: ' + r.problem + '. Trying again.';
    const last = (task.history || []).filter((h) => h.type === 'review').pop();
    return last ? last.note + ' ' + new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  }
  function button(text, fn) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = text; b.addEventListener('click', () => { b.blur(); fn(); }); return b; }
  async function act(task, verb) {
    const r = await api('/' + task.id + '/' + verb, {});
    say(r.ok ? '' : r.message, !r.ok);
    refresh();
  }
  async function cleanOne(task) {
    let r = await api('/' + task.id + '/clean', { ignored: [] }), sent = 0;
    while (r.error === 'ignored' && sent < 2) { sent++; r = await api('/' + task.id + '/clean', { ignored: r.ignored }); r.deleted = true; }
    return r;
  }
  async function clean(task) {
    const r = await cleanOne(task);
    say(r.ok ? 'Removed its checkout. Branch ' + task.branch + ' is still there.' : r.message, !r.ok);
    lastDrawn = '';
    refresh();
  }
  let cleaningAll = false;
  const cleanPile = (tasks) => tasks.filter((t) => t.state === 'done' && !t.worker);
  async function cleanAll() {
    const pile = cleanPile(lastTasks);
    cleaningAll = true; lastDrawn = ''; draw(lastTasks);
    let removed = 0, withIgnored = 0;
    const failed = [];
    for (const task of pile) {
      const r = await cleanOne(task);
      if (r.ok) { removed++; if (r.deleted) withIgnored++; } else failed.push(task.title + ' (' + r.message + ')');
    }
    cleaningAll = false;
    say('Clean up all removed ' + removed + ' task' + (removed === 1 ? '' : 's') + (withIgnored ? ', ' + withIgnored + ' of them with files git ignores' : '') + '.' + (removed ? ' Their branches are still there.' : '') +
      (failed.length ? ' Could not clean up: ' + failed.join('; ') + '.' : ''), failed.length > 0);
    lastDrawn = '';
    refresh();
  }
  async function refresh() {
    const r = await api('');
    if (!r.ok) {
      if (r.error === 'terminal_off') { window.Loading.hide(rows); section.hidden = true; return; }
      if (!answered) window.Loading.fail(rows, 'Tasks could not be read: ' + String(r.message || 'the relay did not answer').replace(/\.$/, '') + '. Start the relay with bun run office if it is stopped. This panel tries again every 2 seconds.');
      return;
    }
    answered = true;
    window.Loading.hide(rows);
    deskNames = Array.isArray(r.desks) ? r.desks : [];
    draw(r.tasks);
    if (window.run) window.run.do({ action: 'tasks', source: 'tasks', list: r.tasks.map((t) => ({ id: t.id, title: t.ticket ? t.ticket + ' · ' + t.title : t.title, state: t.state, pipeline: t.pipeline && t.pipeline.waits ? t.pipeline.state : null, who: (workerOf(t) || {}).id || null })) });
  }
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const submit = form.querySelector('[type=submit]'); submit.toggleAttribute('disabled', true); say('Making a checkout and starting a worker…');
    const r = await api('', { title: $('task-title').value, brief: $('task-brief').value, repo: repoIn.value });
    submit.toggleAttribute('disabled', false);
    if (!r.ok) { say(r.message, true); return; }
    remember('office.taskRepo', repoIn.value);
    $('task-title').value = ''; $('task-brief').value = '';
    say('Started on ' + r.task.branch + '. The brief goes in once the session is ready.');
    refresh();
  });
  refresh();
  window.pollEvery(refresh, 2000);
})();
