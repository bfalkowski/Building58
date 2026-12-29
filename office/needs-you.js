// The Needs you panel in the front office: how many things wait on the person, and one line for each, from the relay
// (relay/needs-you.ts). It reads the list every two seconds, as the huddle bar reads its state. Clicking a line
// opens what it names: the session at its desk, the PR or the failed CI run on GitHub, or the ticket on the Board. A line about
// another relay on the room's state folder has a Stop button, which asks the relay to stop it (relay/old-relays.ts).
// A PR Autopilot handed over because its Dev says a finding is a bug has a Fix it button: the person agrees, and
// the relay lifts the push hold and tells the Dev (POST /autopilot/fix, relay/autopilot.ts). A Push this as you line has a
// details block with the commits, the diff of each workflow file and the command to run (relay/workflow-push.ts).
// A line about iCloud copies in a task's checkout has a Move them away button. It asks the relay to move them under
// the checkout's git folder (POST /floor/move-copies, relay/icloud-copies.ts). Each line has a muted second line, why: why only
// the person can do it (relay/needs-you-plan.ts).
// While the page is open and focused it posts a lease every 30 seconds (POST /needs-you/lease, relay/needs-lease.ts), and the relay
// sends no push for a high item then (relay/needs-alert.ts).
// Until the first answer the panel shows Loading (shared/loading.js). If the first answer fails, it says so with what to do, and
// reads again every two seconds, so the next good answer clears the words.
// A line about a full Ready column (kind ready-full) opens the Board and scrolls to its Ready column (office/tickets.js, event office:column).
(function () {
  'use strict';
  const $ = window.byId;
  const section = $('needs-you'), count = $('needs-you-count'), empty = $('needs-you-empty'), list = $('needs-you-list');
  const params = new URLSearchParams(location.search);
  const channel = params.get('channel');
  if (!channel || !section) return;

  const base = location.origin + '/channels/' + encodeURIComponent(channel);
  const url = base + '/needs-you';
  const TICKET = /^[\w.-]{1,20}$/;
  const PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;
  const RUN = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/;
  const onGithub = (u) => !!u && (PR.test(u) || RUN.test(u));
  let drawn = '', answered = false;
  empty.hidden = true;
  section.hidden = false;
  window.Loading.show(list);

  function open(link) {
    if (link.terminal) {
      const w = window.run && window.run.state().workers.find((x) => x.session && x.session.terminal === link.terminal);
      if (w) window.dispatchEvent(new CustomEvent('office:pick', { detail: { who: w.id, keep: true } }));
    } else if (link.column === 'ready') window.dispatchEvent(new CustomEvent('office:column', { detail: { id: 'ready' } }));
    else if (onGithub(link.url)) window.open(link.url, '_blank', 'noopener');
    else if (link.ticket && TICKET.test(link.ticket)) window.dispatchEvent(new CustomEvent('office:ticket', { detail: { id: link.ticket } }));
  }
  function row(item) {
    const li = document.createElement('li');
    li.dataset.kind = item.kind;
    if (item.severity) li.dataset.severity = item.severity;
    const link = item.link || {};
    const opens = !!(link.terminal || link.column === 'ready' || onGithub(link.url) || (link.ticket && TICKET.test(link.ticket)));
    const b = document.createElement(opens ? 'button' : 'span');
    b.className = 'needs-line';
    b.textContent = item.line;
    if (opens) {
      if (b instanceof HTMLButtonElement) b.type = 'button';
      b.title = link.terminal ? 'Open the session of ' + item.who : link.column ? 'Show the Ready column on the Board' : link.url ? (RUN.test(link.url) ? 'Open the failed run on GitHub' : 'Open the PR on GitHub') : 'Show ' + link.ticket + ' on the Board';
      b.addEventListener('click', () => open(link));
    }
    li.append(b);
    if (typeof item.why === 'string' && item.why) {
      const why = document.createElement('span');
      why.className = 'needs-why'; why.textContent = item.why;
      li.append(why);
    }
    if (Number.isInteger(link.stop) && link.stop > 0) {
      const stop = document.createElement('button');
      stop.type = 'button'; stop.className = 'needs-stop'; stop.textContent = 'Stop';
      stop.title = 'Stop the relay with pid ' + link.stop;
      stop.addEventListener('click', () => {
        stop.disabled = true; stop.textContent = 'Stopping';
        fetch(base + '/old-relays/' + link.stop + '/stop', { method: 'POST' })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { stop.textContent = r && r.ok ? 'Stopped' : 'Not stopped'; stop.title = (r && r.message) || stop.title; drawn = ''; read().then(draw); });
      });
      li.append(stop);
    }
    if (Number.isInteger(link.endJob) && link.terminal) {
      const end = document.createElement('button');
      end.type = 'button'; end.className = 'needs-stop'; end.textContent = 'End it';
      end.title = 'End this one stuck command. The session runs on.';
      end.addEventListener('click', () => {
        end.disabled = true; end.textContent = 'Ending';
        fetch(base + '/floor/end-job', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ who: link.terminal, pid: link.endJob }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { end.textContent = r && r.ok ? 'Ended' : 'Not ended'; end.title = (r && r.message) || end.title; drawn = ''; read().then(draw); });
      });
      li.append(end);
    }
    if (typeof link.moveCopies === 'string' && link.moveCopies) {
      const move = document.createElement('button');
      move.type = 'button'; move.className = 'needs-stop'; move.textContent = 'Move them away';
      move.title = 'Move these copies into the checkout\'s git folder. Nothing is deleted.';
      move.addEventListener('click', () => {
        move.disabled = true; move.textContent = 'Moving';
        fetch(base + '/floor/move-copies', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: link.moveCopies }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { move.textContent = r && r.ok ? 'Moved' : 'Not moved'; move.title = (r && r.message) || move.title; drawn = ''; read().then(draw); });
      });
      li.append(move);
    }
    if (typeof link.fix === 'string' && link.fix) {
      const fix = document.createElement('button');
      fix.type = 'button'; fix.className = 'needs-stop'; fix.textContent = 'Fix it';
      fix.title = 'You agree with the Dev: the finding must be fixed in this PR. This lifts the push hold, and its Dev is told to fix it.';
      fix.addEventListener('click', () => {
        fix.disabled = true; fix.textContent = 'Sending';
        fetch(base + '/autopilot/fix', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: link.fix }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { fix.textContent = r && r.ok ? 'Sent to its Dev' : 'Not sent'; fix.title = (r && r.message) || fix.title; drawn = ''; read().then(draw); });
      });
      li.append(fix);
    }
    if (typeof link.spendCap === 'string' && link.spendCap) {
      const decide = (decision, label, done, extra) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'needs-stop'; b.textContent = label;
        b.addEventListener('click', () => {
          b.disabled = true; b.textContent = 'Sending';
          fetch(base + '/floor/spend-cap', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ task: link.spendCap, decision }, extra)) })
            .then((r) => r.json()).catch(() => null)
            .then((r) => { b.textContent = r && r.ok ? done : 'Not sent'; b.title = (r && r.message) || b.title; drawn = ''; read().then(draw); });
        });
        li.append(b);
      };
      decide('resume', 'Raise the cap to $' + link.raiseTo + ' and resume', 'Resumed', { capUsd: link.raiseTo });
      decide('keep', 'Keep it stopped', 'Kept stopped', {});
    }
    if (typeof link.lesson === 'string' && link.lesson && item.draft) {
      const title = document.createElement('input');
      title.type = 'text'; title.maxLength = 120; title.className = 'needs-why'; title.value = item.draft.title; title.title = 'Title of the ticket for the relay check';
      const text = document.createElement('textarea');
      text.rows = 8; text.maxLength = 6000; text.className = 'needs-why'; text.value = item.draft.text; text.title = 'Body of the ticket for the relay check';
      const pick = (options, title2) => { const s = document.createElement('select'); s.className = 'needs-why'; s.title = title2; for (const o of options) { const e = document.createElement('option'); e.value = o; e.textContent = o; s.append(e); } return s; };
      const priority = pick(['high', 'normal', 'low'], 'Priority of the ticket'), kind = pick(['feature', 'jam'], 'Kind of the ticket');
      li.append(title, text, priority, kind);
      for (const [answer, label, done] of [['file', 'File the check', 'Filed'], ['cannot', 'The relay cannot check this', 'Marked'], ['drop', 'Drop', 'Dropped']]) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'needs-stop'; b.textContent = label;
        b.addEventListener('click', () => {
          b.disabled = true; b.textContent = 'Sending';
          fetch(base + '/needs-you/seen-twice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lesson: link.lesson, answer, title: title.value, text: text.value, priority: priority.value, kind: kind.value }) })
            .then((r) => r.json()).catch(() => null)
            .then((r) => { b.textContent = r && r.ok ? done : 'Not sent'; b.title = (r && r.message) || b.title; drawn = ''; read().then(draw); });
        });
        li.append(b);
      }
    }
    if (typeof link.pause === 'string' && link.pause) {
      const why = document.createElement('input');
      why.type = 'text'; why.maxLength = 200; why.placeholder = 'Why (optional)'; why.className = 'needs-why';
      li.append(why);
      for (const [needed, label] of [['yes', 'Yes'], ['partly', 'Partly'], ['no', 'No']]) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'needs-stop'; b.textContent = label;
        b.title = 'Was this pause needed? ' + label + '. The manager reads your answer before it pauses again.';
        b.addEventListener('click', () => {
          b.disabled = true; b.textContent = 'Sending';
          fetch(base + '/needs-you/pause-verdict', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: link.pause, needed, why: why.value }) })
            .then((r) => r.json()).catch(() => null)
            .then((r) => { b.textContent = r && r.ok ? 'Kept' : 'Not sent'; b.title = (r && r.message) || b.title; drawn = ''; read().then(draw); });
        });
        li.append(b);
      }
    }
    if (item.kind === 'setup-merged' && Array.isArray(item.files)) {
      const more = document.createElement('details');
      more.className = 'needs-diff';
      const head = document.createElement('summary');
      head.textContent = item.files.length + ' file(s) changed';
      const body = document.createElement('pre');
      body.textContent = item.files.map((f) => f.file + '\n' + f.diff).join('\n\n');
      more.append(head, body);
      li.append(more);
    }
    if (item.kind === 'workflow-push' && Array.isArray(item.files)) {
      const more = document.createElement('details');
      more.className = 'needs-diff';
      const head = document.createElement('summary');
      head.textContent = 'Branch ' + item.branch + ', ' + (item.commits || []).length + ' commit(s), ' + item.files.length + ' workflow file(s)';
      const body = document.createElement('pre');
      body.textContent = (item.commits || []).map((c) => c.sha + ' ' + c.subject).join('\n') + '\n\n' + item.files.map((f) => f.file + '\n' + f.diff).join('\n\n') + '\n\n' + item.command;
      more.append(head, body);
      li.append(more);
    }
    if (link.review && typeof link.review.from === 'string' && PR.test(link.review.pr) && window.OfficeReviews) {
      const get = document.createElement('button');
      get.type = 'button'; get.className = 'needs-stop'; get.textContent = 'Get a review';
      get.title = 'Start a review of this PR now. It is your own, and the automatic count does not include it.';
      get.addEventListener('click', () => {
        get.disabled = true; get.textContent = 'Starting';
        fetch(base + '/checkouts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: link.review.from, pr: link.review.pr, prompt: window.OfficeReviews.prBrief(link.review.pr), cols: 120, rows: 32 }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { get.textContent = r && r.ok ? 'Started' : 'Not started'; get.title = (r && r.message) || get.title; drawn = ''; read().then(draw); });
      });
      li.append(get);
    }
    if (typeof link.done === 'string' && link.done) {
      const done = document.createElement('button');
      done.type = 'button'; done.className = 'needs-stop'; done.textContent = 'Done';
      done.title = 'Move its task to Done. Its ticket goes to done too.';
      done.addEventListener('click', () => {
        done.disabled = true; done.textContent = 'Moving';
        fetch(base + '/tasks/' + encodeURIComponent(link.done) + '/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: 'done' }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { done.textContent = r && r.ok ? 'Moved' : 'Not moved'; done.title = (r && r.message) || done.title; drawn = ''; read().then(draw); });
      });
      li.append(done);
    }
    if (item.ticket && TICKET.test(item.ticket)) {
      const a = document.createElement('a');
      a.href = window.OfficeLinks ? window.OfficeLinks.ticket(item.ticket) : 'board.html?channel=' + encodeURIComponent(channel) + '&ticket=' + encodeURIComponent(item.ticket);
      a.target = '_blank'; a.rel = 'noopener'; a.className = 'needs-ref'; a.textContent = 'Ticket ' + item.ticket; a.title = 'Open ticket ' + item.ticket;
      li.append(a);
    }
    if (item.pr && PR.test(item.pr)) {
      const a = document.createElement('a');
      a.href = item.pr; a.target = '_blank'; a.rel = 'noopener'; a.className = 'needs-ref'; a.textContent = 'PR #' + item.pr.split('/').pop(); a.title = 'Open the PR on GitHub';
      li.append(a);
    }
    if (item.id && item.cause) {
      const off = document.createElement('button');
      off.type = 'button'; off.className = 'needs-stop'; off.textContent = 'Dismiss';
      off.title = 'Hide this line. It comes back only if its cause changes.';
      off.addEventListener('click', () => {
        off.disabled = true; off.textContent = 'Hiding';
        fetch(base + '/needs-you/dismiss', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id, cause: item.cause }) })
          .then((r) => r.json()).catch(() => null)
          .then((r) => { if (!r || !r.ok) { off.textContent = 'Not hidden'; off.title = (r && r.message) || off.title; } drawn = ''; read().then(draw); });
      });
      li.append(off);
    }
    return li;
  }
  function draw(s) {
    if (!s || !s.ok) {
      if (!answered) window.Loading.fail(list, 'Needs you could not be read: ' + (s && s.message ? String(s.message).replace(/\.$/, '') : 'the relay did not answer') + '. Start the relay with bun run office if it is stopped. This panel tries again every 2 seconds.');
      return;
    }
    answered = true;
    window.Loading.hide(list);
    const state = JSON.stringify(s.items);
    if (state === drawn) return;
    drawn = state;
    window.dispatchEvent(new CustomEvent('office:needs', { detail: { items: s.items } }));
    count.textContent = String(s.count);
    section.dataset.count = String(s.count);
    empty.hidden = s.count > 0;
    list.textContent = '';
    s.items.forEach((item) => list.append(row(item)));
  }
  const LEASE_EVERY = 30000;
  const holdLease = () => { if (document.hasFocus() && !document.hidden) fetch(url + '/lease', { method: 'POST' }).catch(() => {}); };
  holdLease();
  window.pollEvery(holdLease, LEASE_EVERY);
  window.addEventListener('focus', holdLease);
  const read = () => fetch(url).then((r) => r.json()).catch(() => null);
  read().then(draw).then(() => window.pollEvery(() => read().then(draw), 2000));
})();
