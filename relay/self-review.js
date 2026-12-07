// The Dev's own code-review comes before a review of its PR. The first review and each follow-up review wait until the
// Dev's session transcript shows a call of the pre-PR review skill (skill-steps SELF_REVIEW) made after the time of the
// head's last commit of its own: the newest commit that is not in main, so a merge of main alone adds none.
// A call counts when it is a Skill tool call, or the slash command the relay typed and the Dev answered (an assistant
// message follows it) while the Dev is idle. A call before that commit does not count.
// When there is none, the relay types the skill into the Dev's session once for each head (rec.selfReview: head, at).
// The Dev may run it and push a fix: a head that is new since the typed one, with a call after the typed time, passes,
// and the record is cleared so the next head needs its own call.
// With the pipeline off (pipelinePollSeconds 0) no head is known and nothing is held.
// A Dev with no readable transcript, or a commit time git cannot give, holds nothing. The 30 minute hand-over to the person is
// ticket 1329. Transcript lines are read for the time, the skill name and the role of the line only; no words are kept.
'use strict';
const skillSteps = require('./skill-steps.js');

const SKILL = skillSteps.SELF_REVIEW;
const WAITING = 'Waiting for the Dev\'s code-review.';
const COMMAND = /<command-name>\/?([\w.:-]+)<\/command-name>/;
const is = (name) => name === SKILL || name === skillSteps.short(SKILL);

function callsOf(text, skill = SKILL) {
  const calls = [];
  let typed = null;
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch (err) { continue; }
    const m = e && e.message, at = Date.parse(e && e.timestamp);
    if (!m || !Number.isFinite(at) || e.isMeta) continue;
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m.content) ? m.content : [];
    if (e.type === 'assistant') {
      if (typed !== null) { calls.push({ at: typed, typed: true }); typed = null; }
      if (parts.some((p) => p && p.type === 'tool_use' && p.name === 'Skill' && p.input && (p.input.skill === skill || p.input.skill === skillSteps.short(skill)))) calls.push({ at, typed: false });
    } else if (e.type === 'user') {
      const c = parts.map((p) => (p && p.type === 'text' ? String(p.text) : '')).join('\n').match(COMMAND);
      if (c && is(c[1]) && skill === SKILL) typed = at;
    }
  }
  return calls;
}

function check({ calls, commitAt, idle, record, head }) {
  const usable = (calls || []).filter((c) => !c.typed || idle);
  if (usable.some((c) => c.at > commitAt)) return { ok: true, clear: true };
  const typed = record && record.head !== head ? record : null;
  if (typed && usable.some((c) => c.at > typed.at)) return { ok: true, clear: true };
  return { ok: false, type: !record || record.head !== head };
}

const typedText = (pr, number) => '/' + SKILL + ' Review your own diff on PR ' + number + ' against the ticket and CODING_STANDARDS.md, fix what it finds, push, and add a Self-review line to the PR body. (' + pr + ')';

module.exports = { callsOf, check, typedText, WAITING, SKILL };
