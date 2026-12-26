// The rollback signals (relay/rollback-signals.ts): which signs say a merge the room made let something bad through, and what
// each says. Plain functions with no side effects, so the tests can give each one its facts. See
//
//   RUNGS                     level 3 to 6 -> the signals that turn that rung back
//   revertedPr(pr)            the number of the PR a merged PR reverts, from its branch (revert-<n>-...) or its body (Reverts #<n>), or null
//   namesPr(text, repo, n)    whether a ticket's text names PR n of that repo: its link, PR #n or #n
//   signalsOf(facts)          [{ kind, key, number, pr, at, ticket?, ... }] for the signals the facts hold
//   wording(signal)           what the signal saw, in one plain sentence
//
// The signals, for a PR the Lead or Autopilot merged (a merge by the person is never recorded, so never a signal):
//   revert    a PR merged on main reverts it. Matched by PR number, never by title.
//   red       the newest failed CI run on main ran on the merge commit of that PR (GitHub says which PR a commit came from).
//   reopened  its ticket was seen done after the merge and is not done now.
//   bug       a ticket of kind bug, filed after the merge, names the PR.
// facts: { merges: [{ pr, number, repo, ticket, at, doneSeen }], reverts: [{ number, reverts, url, at }],
//   reds: [{ url, sha, at, prs: [number] }], tickets: [{ id, status, kind, title, body, createdAt }] }

const SIGNALS = ['revert', 'red', 'reopened', 'bug'];
const RUNGS = { 3: SIGNALS, 4: SIGNALS, 5: SIGNALS, 6: SIGNALS };
const WORDS = {
  revert: 'a PR the room merged was reverted on main',
  red: 'main went red on the merge commit of a PR the room merged',
  reopened: 'the ticket of a PR the room merged was reopened',
  bug: 'a bug ticket names a PR the room merged'
};

function revertedPr(pr) {
  const branch = /^revert-(\d+)\b/i.exec(String((pr && pr.headRefName) || ''));
  if (branch) return Number(branch[1]);
  const body = /\bReverts\s+(?:[\w.-]+\/[\w.-]+)?#(\d+)/.exec(String((pr && pr.body) || ''));
  return body ? Number(body[1]) : null;
}

function namesPr(text, repo, n) {
  const t = String(text || '');
  const link = new RegExp('github\\.com/' + String(repo).replace(/[.]/g, '\\.') + '/pull/' + n + '(?!\\d)', 'i');
  return link.test(t) || new RegExp('(?:\\bPR\\s*|#)' + n + '(?!\\d)', 'i').test(t);
}

const isDone = (t) => t.status === 'done';
const isOpen = (t) => ['triage', 'ready', 'parked', 'started'].includes(t.status);

function signalsOf(facts) {
  const out = [];
  const merges = facts.merges || [];
  const by = (n) => merges.find((m) => m.number === n);
  for (const r of facts.reverts || []) {
    const m = by(r.reverts);
    if (m && r.number !== m.number) out.push({ kind: 'revert', key: 'revert|' + m.number + '|' + r.number, number: m.number, pr: m.pr, at: r.at, by: m.by, via: r.url });
  }
  for (const run of facts.reds || []) for (const n of run.prs || []) {
    const m = by(n);
    if (m) out.push({ kind: 'red', key: 'red|' + run.url, number: m.number, pr: m.pr, at: run.at, by: m.by, via: run.url });
  }
  for (const m of merges) {
    const t = m.ticket && (facts.tickets || []).find((x) => x.id === m.ticket);
    if (t && m.doneSeen && isOpen(t)) out.push({ kind: 'reopened', key: 'reopened|' + t.id + '|' + m.number + '|' + m.doneSeen, number: m.number, pr: m.pr, at: null, by: m.by, ticket: t.id });
    for (const b of facts.tickets || []) {
      if (b.kind !== 'bug' || b.id === m.ticket || !(Date.parse(b.createdAt) >= Date.parse(m.at)) || !namesPr((b.title || '') + '\n' + (b.body || ''), m.repo, m.number)) continue;
      out.push({ kind: 'bug', key: 'bug|' + b.id + '|' + m.number, number: m.number, pr: m.pr, at: b.createdAt, by: m.by, ticket: b.id });
    }
  }
  return out;
}

const wording = (s) => WORDS[s.kind] + (s.ticket ? ' (ticket ' + s.ticket + ')' : '');

export { SIGNALS, RUNGS, WORDS, revertedPr, namesPr, signalsOf, wording, isDone };
