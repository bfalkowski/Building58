// Automatic reviews: the relay, not the page, starts them, so they start while the page is closed.
//
//
//   The first review. A session runs gh pr create, and its hook sends the PR. While Review PRs
//   automatically is on (it starts on), the relay starts a reviewer in its own checkout of the PR,
//   once the PR's pipeline is green (relay/pipeline.ts). A hook from a session the room does not run counts
//   only for a PR of a repo the room has a clone of (roomKnows in relay/checkouts.ts). Any other PR is
//   ignored with a log line, since the person's global hooks report every session on this computer (T-192).
//   A hook from a task's Dev whose PR head is not the task's branch, or is a fork, starts no first review, the
//   same check that keeps the link off the task (headOf in relay/tasks.ts). When gh cannot tell, the review starts.
//   A review the checkout refuses as unrelated, of another project, is dropped and not tried again, and the
//   panel says so once, since a line may already say its review starts.
//   A follow-up review. While Review again after each push is on (it starts off, article 5), a reviewed
//   PR whose head is not the commit its last review read owes one (followUpOwed in office/reviews.js).
//   Each tick compares the head the pipeline last heard with that commit, so a push whose hook was lost,
//   say while the relay restarted, still gets its review. A push hook only asks GitHub sooner. The
//   reviewer starts once the Dev's turn ends and no review of that PR runs. Several pushes bring one
//   review, of the latest commit. The reviewer is told to check each finding of the earlier review.
//   With the pipeline off (pipelinePollSeconds 0) the relay knows no heads, so only the push hook
//   queues a follow-up, as before.
//   What the reviewer reads (the brief is office/reviews.js, and relay/checkouts.ts adds the part that needs the checkout):
//   the ticket the PR is for, its title and body cleaned with keepLines and fenced as data, then in a second fence the notes the person wrote on the ticket (not notes from sessions, not GitHub comments), newest kept, up to 2000 characters, as part of the ask; or a line that the PR has no
//   ticket; the diff of the commit its checkout holds, which the relay recorded when it started the review, not the
//   branch's newest head, so a push during the review changes nothing it reads; and the bar for a blocking finding.
//   Every brief here (first, follow-up, reply, the Lead's) gets that part, since the checkout adds it to each prompt.
//   While low-load mode is on (relay/low-load.ts), no automatic review starts, first or follow-up: the tick skips them (a first review the person asked for is not skipped) and the hold counts as no
//   try, so MAX_TRIES is not used up. A first review that arrives meanwhile waits as held. They start once the mode ends. Get a review is not held.
//   Either review waits for the pipeline. While it waits, no desk is used: the relay asks gh. A red
//   pipeline starts no review, and the Dev is told once for each commit. A push that turns it green
//   starts the review then.
//   Either review also waits while the PR's description has a line that says a part is not built and names no ticket or proposal
//   (relay/unbuilt-plan.ts), or asks for a report of one run in its ticket's criteria and holds none: the Dev is told once for each set of such lines, and the review starts once the description names one.
//   Either review also waits for the Dev's own code-review (relay/self-review.ts, passes): until the Dev's transcript shows a
//   call of the pre-PR review skill after the head's last commit of its own, the relay types the skill into the Dev's
//   session once for each head and the PR's line says it waits. A merge of main alone needs none. The hand-over to the
//   person after 30 minutes is ticket 1329.
//   Either review that finds every desk taken waits for one, and frees one by itself (makeRoom, T-374). A first
//   review's wait counts from the PR's hook, not from when the check of its branch ends, so the PR opened first
//   waits longest even when that check is slower for it. Each
//   tick it stops at most one session, for the review that has waited longest, and only once no session it
//   stopped is still ending: the one relay/stop-verdict.ts forReview picks. It says so in the news, and
//   Autopilot puts it on the PR's line. When it may stop none, the wait is a deadlock that Needs you names.
//
// A reviewer refused by auto mode (relay/refused.ts, reviewRefused) is stopped and one fresh review of the same head is queued, not counted; a second refusal on the same head sets the PR's failed mark with the command and the reason, except a second refusal at ticket.ts verdict (ticket 2355): that queues one more review whose brief says to run the verdict command as a line of its own (pending.alone, ALONE), and a third sets the failed mark.
//
// Every review that starts, first, follow-up or Get a review, is told to the PR's Dev as a saved message:
// the PR, the commit the reviewer reads, and the reviewer's name. The relay names each session as it
// starts it (relay/seats.ts). With no roster there is no name, and the message says A reviewer.
//
// While Use lessons is on, each reviewer's prompt, first, follow-up or the Lead's, ends with (in a follow-up, after the history) the lessons block for the
// reviewer role and the PR's repo (relay/lessons.ts), and the lesson ids that went in are kept on the PR's task
// (task.lessonBriefs) once the reviewer has started. Get a review from the page builds its prompt in the page and
// carries no block.
//
// A push that is only a merge of main, with the PR's own changes the same as at the last review, starts no review and
// is no round: relay/main-merge.ts checks it, and the PR's record counts it in mainMerges.
//
// Each PR gets at most MAX_AUTO_REVIEWS automatic reviews, the first one included. A push after that
// waits on the person: the Floor says so, and the Lead gets a saved message. Get a review is the
// person's own and is not counted, though it asks for a verdict like an automatic review. Which
// review starts, and when, is office/reviews.js, which the page also loads for Get a review. The
// switches, the counts and the commit each PR's last review read are
// kept in RELAY_REVIEWS_FILE, so a restart keeps them.
//
// The Lead asks for a review (T-98): POST /reviews/lead with { pr }, from ticket.ts review, while the person's
// switch Let the Lead start reviews is on (off by default, article 5), or while Autopilot is on whatever the
// switch says (T-333; autopilot.follows, from relay/autopilot.ts, says it is on). Only the Lead's token reaches it
// (relay/server.ts); the person's key gets 403, since the page has Get a review. It is the review Get a review
// starts on a session with a PR: the same checkouts.create, brief and verdict ask, in its own checkout, and the
// reviewer posts and leaves. The relay refuses a PR that is no task's, one that a reviewer is reviewing or is
// about to, an ask with no desk free, and a PR that has had MAX_AUTO_REVIEWS. The Lead's reviews count in the
// same per-PR count as the automatic ones, taken before the start so two asks cannot both pass the limit, and
// given back if the start fails. It takes the place of a first review or a follow-up that waits, so a PR does
// not get two reviews. The Lead never reviews in its own session.
//
// The person starts a review of any open PR (POST /reviews/start with { pr }, only the person's key; a session's token
// gets 403). The PR may be one no task or session owns, as long as the room has a clone of its repo (roomCloneOf in
// relay/checkouts.ts). It is the first review: held for a green pipeline and a free desk like the hook's, with the same
// brief and no word of who asked, and counted like it. It is refused with 404 no_clone for a repo with no clone, 409
// reviewing for a PR under review or waiting, 409 reviewed for a PR that has a review already, 409 closed for a PR
// that is not open, and 409 limit when no review may start. It starts even with Review PRs automatically off, since
// the person asked. A room at trust level 1 reviews it and never merges it. Autopilot merges only a task's PR, and the relay's own revert PR of a red main (relay/autopilot.ts lookAtRevert).
//
// A follow-up on the same commit gives the reviewer the Dev's last reply: the last comment by the room's own
// login that starts with the Dev mark (self in relay/pr-comments.ts), never one by another account.
// The whole follow-up prompt, with the verdict ask, the gate note, the lessons and the history, stays within the terminal's 16000 characters: the reply is cut (3000 at most, less when the rest is long) with a line that says to read it with gh pr view <pr> --comments, and the history gets what is left.
// That follow-up is also asked for by the relay mechanic (oweAnswer, relay/mechanic.ts) when the Dev answered with a description edit or a
// marked reply after the last review that no hook saw, with the Dev idle: it queues the same pending follow-up, counts against the
// review limit, and at the limit hands the PR to the person like oweReply does.
// Like the terminal, the routes answer only the room page and its sessions on this machine, while RELAY_TERMINAL=1.
// A red pipeline's message to the Dev names each failing check with its link and log tail (relay/failing-checks.ts), and goes again when the set of failing checks changes.
import { pageScript } from './page-script.ts';
import * as state from './state.ts';
import * as files from './store.ts';
import * as terminal from './terminal.ts';
import * as pause from './pause.ts';
import { livenessOf } from './liveness.ts';
import { samePr } from './desk.ts';
import * as tasks from './tasks.ts';
import * as headToHead from './head-to-head.ts';
import * as checkouts from './checkouts.ts';
import * as delivery from './delivery.ts';
import { claim } from './lockfile.ts';
import * as reviewHistory from './review-history.ts';
import * as prComments from './pr-comments.ts';
import { keepLines, oneLine } from './clean.ts';
import * as door from './gh.ts';
import * as conflictText from './conflict-text.ts';
import * as floorModule from './floor.ts';
const { PR_URL, prBrief, followBrief, followUps, followUpOwed } = pageScript('reviews.js');
import * as config from './config.ts';
import * as pipeline from './pipeline.ts';
import * as failing from './failing-checks.ts';
import * as mainMerge from './main-merge.ts';
import * as selfReview from './self-review.ts';
import * as unbuilt from './unbuilt-plan.ts';
import * as seatSteps from './seat-steps.ts';
import fs from 'fs';
import { execFile } from 'child_process';
import { localOnly } from './local-only.ts';
import * as hooks from './hooks.ts';
import * as lessonsModule from './lessons.ts';
import * as lowLoad from './low-load.ts';
const MAX_AUTO_REVIEWS = () => config.get('maxAutoReviews');

const FILE = state.file('reviews.json', 'RELAY_REVIEWS_FILE');
const RETRY_MS = () => config.get('reviewRetrySeconds') * 1000, MAX_TRIES = 3;
const TICK = 1000, NEWS_KEPT = 20, LEAD_KEEP = 12 * 60 * 60 * 1000;
const ENDING_WAIT = 10 * 1000;

const ownsFile = claim(FILE);
type Channel = { prs: Record<string, any>, [key: string]: any };
let store: Record<string, Channel> = {};
if (ownsFile) store = files.load(FILE, {}, files.isRecordOf((c) => files.isRecord(c) && files.isRecord(c.prs)));
function save() {
  if (!ownsFile) return;
  try {
    files.save(FILE, store);
  } catch (e) { console.error('Could not save reviews to ' + FILE + ': ' + e.message); }
}
const chOf = (channel): Channel => store[channel] || (store[channel] = { prs: {} });
const useAutopilot = hooks.autopilotView;
const followsPushes = (channel) => switchesOf(channel).again || hooks.autopilotView.fn.follows(channel);
const switchesOf = (channel) => { const c = chOf(channel); return { auto: c.auto !== false, again: c.again === true }; };
const recOf = (channel, pr) => chOf(channel).prs[pr] || null;
const number = (pr) => '#' + pr.split('/').pop();

const opened = new Map();
const starting = new Set<string>();
const briefing = new Set();
const news = new Map();
hooks.deliveryDrop((key) => key.startsWith('review-start '));
let newsSeq = 0, ctx = null;
function say(channel, text, state?, id?) {
  const list = news.get(channel) || [];
  list.push({ seq: ++newsSeq, at: new Date().toISOString(), text, state: state || '', terminal: id || null });
  news.set(channel, list.slice(-NEWS_KEPT));
  if (ctx) ctx.log(text);
}

const isReviewer = (t) => !headToHead.isInfo(t) && (t.role === 'reviewer' || !!t.reviewOf);
function sessionOf(channel, ev) {
  const sid = String(ev.session_id || '');
  return terminal.all(channel).find((t) => (ev.terminal && t.id === ev.terminal) || (sid && t.sessionId.startsWith(sid))) || null;
}
function prOf(channel, t) {
  const w = tasks.workOf(channel, t);
  return (w && w.pr) || opened.get(t.id) || null;
}

const PR_REPO = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\//i;
function lessonsFor(channel, pr) {
  const task = tasks.list(channel).find((t) => t.pr === pr);
  const m = PR_REPO.exec(String(pr));
  const got = lessonsModule.briefBlock('reviewer', { repo: m ? (m[1] + '/' + m[2]).toLowerCase() : null, title: task && task.title, text: task && task.brief });
  return { text: got.text + lessonsModule.reportAsk('reviewer'), ids: got.ids };
}
function noteLessons(channel, pr, brief, ids) {
  const task = ids.length && tasks.list(channel).find((t) => t.pr === pr);
  if (!task) return;
  task.lessonBriefs = (task.lessonBriefs || []).concat({ at: new Date().toISOString(), brief, ids }).slice(-20);
  tasks.save();
}
async function startReview(channel, body) {
  const key = channel + ' ' + body.pr;
  starting.add(key);
  try {
    const [status, out] = await checkouts.create(channel, Object.assign({ cols: 120, rows: 32, auto: true }, body), ctx);
    if (status >= 400) ctx.log('No reviewer for ' + body.pr + ': ' + out.message);
    return out;
  } catch (e) {
    return { ok: false, message: e.message };
  } finally { starting.delete(key); }
}
const startedNews = (channel, out, what) => say(channel, 'A reviewer is starting ' + what + '. Click them to watch.', 'wait', out.id);
async function startTrial(channel, pr, held, lessons) {
  const task = tasks.list(channel).find((t) => t.pr === pr);
  if (!headToHead.isTrial(task)) return;
  const out = await startReview(channel, headToHead.trialBody(task, { from: held.from, pr, prompt: prBrief(pr) + hooks.autopilotView.fn.ask(channel) + lessons.text, lessons: lessons.ids }));
  say(channel, out.ok ? 'A second reviewer, for information only, is reading PR ' + number(pr) + '. Its verdict does not count.' : 'The second reviewer of PR ' + number(pr) + ' did not start, so only the counted review runs: ' + (out.message || 'no reason given') + '.', out.ok ? 'wait' : 'off', out.id);
}
async function firstReview(channel, pr, held) {
  const c = chOf(channel);
  c.prs[pr] = { count: 1, head: null, pending: null, waits: false, from: held.from };
  save();
  const lessons = lessonsFor(channel, pr);
  const out = await startReview(channel, { from: held.from, pr, prompt: headToHead.blindFor(tasks.list(channel).find((t) => t.pr === pr)) + prBrief(pr) + hooks.autopilotView.fn.ask(channel) + lessons.text, lessons: lessons.ids });
  if (out.ok) noteLessons(channel, pr, 'review', lessons.ids);
  if (out.ok) { startedNews(channel, out, 'a review of PR ' + number(pr)); await startTrial(channel, pr, held, lessons); return; }
  const rec = c.prs[pr];
  if (!rec) return;
  rec.count = Math.max(0, rec.count - 1);
  if (rec.count || rec.head) { save(); return; }
  if (out.error === 'unrelated') { delete c.prs[pr]; delivery.drop(channel, 'pipeline ' + pr); save(); say(channel, 'No review of PR ' + number(pr) + ': it is of another project.'); return; }
  if (out.error === 'full') {
    rec.first = Object.assign({}, held, { desk: true });
    save();
    if (!held.desk) say(channel, 'No desk is free for the review of PR ' + number(pr) + '. It starts once a desk is free.', 'wait');
    return;
  }
  const tries = (held.tries || 0) + 1;
  if (tries < MAX_TRIES) { rec.first = Object.assign({}, held, { desk: false, tries, notBefore: Date.now() + RETRY_MS() }); save(); return; }
  gaveUp(channel, pr, rec, 'first', out);
}
function gaveUp(channel, pr, rec, which, out) {
  rec.failed = out.message || 'the relay did not say why.';
  save();
  const empty = which === 'empty';
  say(channel, empty ? 'The review of PR ' + number(pr) + ' came back empty twice. Press Get a review on its session.' : 'The ' + which + ' review of PR ' + number(pr) + ' could not start ' + MAX_TRIES + ' times: ' + rec.failed + ' Press Get a review on its session.', 'off');
  delivery.save(channel, { key: 'review-limit ' + pr, to: 'lead', expiresAt: Date.now() + LEAD_KEEP,
    text: empty ? 'The review of PR ' + pr + ' came back empty twice, so its review waits on the person. Tell them it is theirs to review or to start a review with Get a review.' : 'The automatic review of PR ' + pr + ' could not start ' + MAX_TRIES + ' times (' + rec.failed + '), so its review waits on the person. Tell them it is theirs to review or to start a review with Get a review.' });
}
async function history(channel, pr, used) {
  try {
    const got = await prComments.itemsOf(pr);
    if (got.failed) return '';
    return reviewHistory.text(got.items, { earlier: await reviewHistory.earlierOf(tasks.list(channel).find((t) => t.pr === pr), pr, door.pr), budget: Math.min(5500, 7800 - used) });
  } catch (e) { return ''; }
}
const REPLY_MAX = 3000;
const ALONE = ' Auto mode refused the reviewer before you at the verdict command, twice. Run the verdict command (verdict merge or verdict fix) as the only command of its line, with nothing before it and nothing after it: no cd, no &&, no ; and no gh call on that line. Then post your review comment as a separate command.';
async function replyBrief(pr, others = 0) {
  let reply = '';
  try {
    const got = await prComments.itemsOf(pr);
    const mine = got.failed ? [] : got.items.filter((i) => i.self && i.body.startsWith(prComments.DEV_MARK)).sort((a, b) => (a.at || 0) - (b.at || 0));
    if (mine.length) reply = keepLines(mine[mine.length - 1].body.replace(prComments.DEV_MARK, '').trim(), 100000);
  } catch (e) { reply = ''; }
  const head = prBrief(pr) + ' The review of this commit asked for fixes. Its Dev answered with a reply or a new PR description and pushed no new commit, so read the same commit again (gh pr view ' + pr + ' shows the description). Check the Dev\'s reply (gh pr view ' + pr + ' --comments): if it fixes a finding that is not in the code, such as the PR description, say whether that finding is now fixed; if it gives a reason a finding is not a bug, say whether the reason holds. A finding the reply does not answer keeps its kind.' + prComments.DATA;
  if (!reply) return head;
  const lead = ' The Dev\'s reply:\n', cut = '\n[The reply was cut. Read it in full with gh pr view ' + pr + ' --comments.]';
  const room = Math.min(REPLY_MAX, terminal.MAX_PROMPT - head.length - others - lead.length);
  if (reply.length <= room) return head + lead + reply;
  if (room < cut.length + 100) {
    const gone = ' The Dev\'s reply is not shown here. Read it with gh pr view ' + pr + ' --comments.';
    return head.length + gone.length + others <= terminal.MAX_PROMPT ? head + gone : head;
  }
  return head + lead + reply.slice(0, room - cut.length).trimEnd() + cut;
}
async function followUp(channel, pr, from) {
  const rec = recOf(channel, pr), p = rec.pending;
  rec.pending = null;
  if (!p.again) rec.count += 1;
  save();
  const key = channel + ' ' + pr;
  briefing.add(key);
  let base, prompt;
  const lessons = lessonsFor(channel, pr);
  try {
    const extra = hooks.autopilotView.fn.ask(channel) + (p.alone ? ALONE : '') + hooks.autopilotView.fn.gateNote(channel, pr);
    base = (p.same ? await replyBrief(pr, extra.length + lessons.text.length) : followBrief(pr, hooks.autopilotView.fn.since(channel, pr))) + extra;
    prompt = base + await history(channel, pr, base.length + lessons.text.length) + lessons.text;
    if (prompt.length > terminal.MAX_PROMPT) prompt = base + lessons.text;
  } finally { briefing.delete(key); }
  const out = await startReview(channel, { from, pr, prompt, lessons: lessons.ids, unlessAt: p.again || p.same ? undefined : rec.head });
  if (out.ok && !out.unchanged) noteLessons(channel, pr, 'follow-up review', lessons.ids);
  if (out.ok && !out.unchanged) { startedNews(channel, out, 'a follow-up review of PR ' + number(pr)); return; }
  if (!p.again) rec.count = Math.max(0, rec.count - 1);
  if (out.ok) { save(); say(channel, 'PR ' + number(pr) + ' has no new commits since its last review, so no follow-up review started.'); return; }
  if (out.error === 'unrelated') { save(); return; }
  if (out.error === 'full') { if (!rec.pending) needsDesk(channel, pr, rec, p); return; }
  const tries = (p.tries || 0) + 1;
  if (tries >= MAX_TRIES) { gaveUp(channel, pr, rec, 'follow-up', out); return; }
  if (!rec.pending) rec.pending = Object.assign({}, p, { tries, notBefore: Date.now() + RETRY_MS() });
  save();
}
function needsDesk(channel, pr, rec, p) {
  rec.pending = Object.assign({}, p, { desk: true });
  save();
  if (!p.desk) say(channel, 'No desk is free for the follow-up review of PR ' + number(pr) + '. It starts once a desk is free.', 'wait');
}
function waitOnPerson(channel, pr) {
  const rec = recOf(channel, pr);
  rec.pending = null;
  if (rec.waits) { save(); return; }
  rec.waits = true; save();
  say(channel, 'PR ' + number(pr) + ' has had ' + MAX_AUTO_REVIEWS() + ' automatic reviews, and has new commits. Press Get a review on its session for another.', 'off');
  delivery.save(channel, { key: 'review-limit ' + pr, to: 'lead', expiresAt: Date.now() + LEAD_KEEP,
    text: 'PR ' + pr + ' has had ' + MAX_AUTO_REVIEWS() + ' automatic reviews and has new commits since the last one, so its next review waits on the person. Tell them it is theirs to review or to start a review with Get a review.' });
}

const OUT_OF_REVIEWS = 'it is out of automatic reviews';
function noReview(channel, pr) {
  const rec = recOf(channel, pr);
  if (!rec || rec.first || rec.pending || reviewing(channel, pr)) return '';
  if (!switchesOf(channel).auto) return 'Review PRs automatically is off';
  if (rec.failed) return 'its automatic review could not start';
  if (rec.waits || (rec.count || 0) >= MAX_AUTO_REVIEWS()) return OUT_OF_REVIEWS;
  return '';
}
function giveReview(channel, pr) {
  const rec = recOf(channel, pr), max = MAX_AUTO_REVIEWS();
  if (!rec) return;
  if ((rec.count || 0) >= max) rec.count = max - 1;
  rec.waits = false;
  delete rec.failed;
  save();
}

function passes(channel, pr, rec, held, lastHead) {
  if (!pipeline.on()) { rec.why = null; return true; }
  const p = pipeline.of(pr);
  const g = pipeline.gate(p, { heldAt: held.at, lastHead, now: Date.now(), grace: config.get('pipelineNoChecksSeconds') * 1000 });
  rec.why = g.go ? null : g.why;
  if (g.gone) { gone(channel, pr, rec, g.why); return false; }
  if (g.go) {
    if (rec.conflictAt) { rec.conflictAt = null; delivery.drop(channel, 'conflict ' + pr); save(); }
    if (rec.red) { rec.red = null; rec.redSet = null; delivery.drop(channel, 'pipeline ' + pr); save(); }
    if (g.why) say(channel, 'PR ' + number(pr) + ': ' + g.why);
    if (unbuiltHolds(channel, pr, rec, held, p.body, { brief: (tasks.list(channel).find((t) => t.pr === pr) || {}).brief })) return false;
    return !selfReviewHolds(channel, pr, rec, held, p.head);
  }
  if (g.conflict) { if (rec.conflictAt !== p.head) conflicted(channel, pr, rec, held, p.head); return false; }
  if (g.red && (rec.red !== p.head || failing.unseen(rec, 'redSet', p.head, p.failed))) failed(channel, pr, rec, held, p.head, p.failed);
  return false;
}
const ownCommits = new Map(), lookups = new Map(), transcripts = new Map();
const lookedUp = (from, head) => lookups.get(from + ' ' + head);
function ownCommitAt(from, head) {
  const key = from + ' ' + head;
  if (ownCommits.has(key)) return ownCommits.get(key);
  ownCommits.set(key, undefined);
  lookups.set(key, gitIn(from)(['log', '--no-merges', '-1', '--format=%ct', 'origin/main..' + head]).then((out) => ownCommits.set(key, Number(out.trim()) * 1000 || 0), (e) => { ownCommits.set(key, 0); if (ctx) ctx.log('No self-review check for ' + head + ': ' + e.message); }));
  return undefined;
}
function callsFile(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  const was = transcripts.get(file);
  if (was && was.size === st.size && was.mtime === st.mtimeMs) return was.calls;
  let calls;
  try { calls = selfReview.callsOf(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
  transcripts.set(file, { size: st.size, mtime: st.mtimeMs, calls });
  return calls;
}
function selfReviewFacts(channel, pr, held, head, o: Record<string, any> = {}) {
  const dev = o.dev || (held.dev && terminal.find(channel, held.dev)) || devOf(channel, pr);
  if (!dev || dev.exited || isReviewer(dev) || dev.role !== 'dev' || !head) return null;
  const file = seatSteps.fileOf(dev.cwd, dev.sessionId, process.env.CLAUDE_CONFIG_DIR);
  const calls = file && callsFile(file);
  if (!calls) return null;
  return { dev, calls, idle: dev.state === 'idle', commitAt: o.commitAt === undefined ? ownCommitAt(held.from || dev.cwd, head) : o.commitAt };
}
function selfReviewOverdue(channel, pr, head, now = Date.now(), o: Record<string, any> = {}) {
  const rec = recOf(channel, pr), f = rec && rec.selfReview && selfReviewFacts(channel, pr, rec.pending || rec.first || {}, head, o);
  if (!f || !f.commitAt) return false;
  return selfReview.overdue({ calls: f.calls, commitAt: f.commitAt, idle: f.idle, record: rec.selfReview, head, now, ms: o.ms });
}
function selfReviewCalledSince(channel, pr, at, o: Record<string, any> = {}) {
  const rec = recOf(channel, pr), f = selfReviewFacts(channel, pr, (rec && (rec.pending || rec.first)) || {}, 'head', o);
  return !!f && selfReview.calledSince({ calls: f.calls, at, idle: f.idle });
}
const selfReviewWaits = (channel, pr) => { const rec = recOf(channel, pr); return !!rec && !!rec.selfReview && !!devOf(channel, pr); };
function selfReviewHolds(channel, pr, rec, held, head, o: Record<string, any> = {}) {
  const f = selfReviewFacts(channel, pr, held, head, o);
  if (!f) return false;
  const { dev, calls, commitAt } = f;
  if (commitAt === undefined) { rec.why = selfReview.WAITING; return true; }
  if (!commitAt) return false;
  const r = selfReview.check({ calls, commitAt, idle: f.idle, record: rec.selfReview, head });
  if (r.ok) { if (rec.selfReview) { delete rec.selfReview; save(); } return false; }
  rec.why = selfReview.WAITING;
  if (r.type) {
    rec.selfReview = { head, at: Date.now() };
    delivery.save(channel, { key: 'self-review ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: Date.now() + LEAD_KEEP, text: oneLine(selfReview.typedText(pr, number(pr)), 600) });
    save();
    say(channel, 'PR ' + number(pr) + ' waits for its Dev\'s code-review. The Dev was asked to run it.', 'wait', dev.id);
  }
  return true;
}
function unbuiltHolds(channel, pr, rec, held, body, o: Record<string, any> = {}) {
  const lines = typeof body === 'string' ? unbuilt.unbuiltOf(body).concat(unbuilt.unreportedOf(body, o.brief)) : [];
  if (!lines.length) { if (rec.unbuilt) { delete rec.unbuilt; delivery.drop(channel, 'unbuilt ' + pr); save(); } return false; }
  rec.why = 'Its description says a part is not built and names no ticket for it.';
  const key = lines.join('\n');
  if (rec.unbuilt === key) return true;
  rec.unbuilt = key; save();
  const dev = o.dev || (held.dev && terminal.find(channel, held.dev));
  if (!dev || dev.exited) { say(channel, 'PR ' + number(pr) + ' says a part is not built and names no ticket for it, so no review started, and nobody could be told: its Dev\'s session has ended.', 'off'); return true; }
  delivery.save(channel, { key: 'unbuilt ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: Date.now() + LEAD_KEEP, text: unbuilt.typedText(pr, lines) });
  say(channel, 'PR ' + number(pr) + ' says a part is not built and names no ticket for it, so no review started. Its Dev was told.', 'wait', dev.id);
  return true;
}
function gone(channel, pr, rec, why) {
  delivery.drop(channel, 'pipeline ' + pr); delivery.drop(channel, 'conflict ' + pr);
  if (rec.first && !rec.count && !rec.head) delete chOf(channel).prs[pr];
  else { delete rec.first; rec.pending = null; rec.why = null; }
  save();
  say(channel, 'No review of PR ' + number(pr) + ': ' + why);
}
function failed(channel, pr, rec, held, head, checks: any[] = []) {
  rec.red = head; failing.unseen(rec, 'redSet', head, checks); save();
  const dev = held.dev && terminal.find(channel, held.dev);
  const after = ' The review starts once a push turns it green.';
  if (!dev) { say(channel, 'The pipeline failed on PR ' + number(pr) + ', so no review started, and nobody could be told: its Dev\'s session has ended.' + after, 'off'); return; }
  const head0 = 'The pipeline failed on ' + pr + ', so its review has not started.';
  const tail0 = 'Fix it on your branch and push. The review starts once the checks pass.';
  const send = (text) => delivery.save(channel, { key: 'pipeline ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: Date.now() + LEAD_KEEP, text });
  if (checks.length) failing.textOf(checks, held.from || dev.cwd).then((lines) => send(head0 + ' The failing checks:\n' + lines + '\n' + tail0));
  else send(head0 + ' Run gh pr checks ' + pr + ' to see which check failed. ' + tail0);
  say(channel, 'The pipeline failed on PR ' + number(pr) + ', so no review started. Its Dev was told.' + after, 'off', dev.id);
}
function conflicted(channel, pr, rec, held, head) {
  const was = rec.conflictAt;
  rec.conflictAt = head; save();
  const dev = held.dev && terminal.find(channel, held.dev);
  const after = ' The review starts once a push clears the conflict and the pipeline is green.';
  if (!dev) { say(channel, 'PR ' + number(pr) + ' conflicts with main, so no review started, and nobody could be told: its Dev\'s session has ended.' + after, 'off'); return; }
  const send = (files) => {
    delivery.save(channel, { key: 'conflict ' + pr, terminal: dev.id, sessionId: dev.sessionId, expiresAt: Date.now() + LEAD_KEEP, text: was ? conflictText.again(pr, head, files) : conflictText.first(pr) });
    say(channel, 'PR ' + number(pr) + (was ? ' still' : '') + ' conflicts with main, so no review started. Its Dev was told' + (was && files.length ? ' which files conflict' : '') + '.' + after, 'off', dev.id);
  };
  if (was) conflictText.conflictFiles(held.from || dev.cwd).then(send); else send([]);
}
const watched = (channel, r) => r.first || r.pending || (r.head && !r.closed && followsPushes(channel));
pipeline.watch(() => Object.entries(store).flatMap(([channel, c]) => Object.entries((c && c.prs) || {}).filter(([, r]) => watched(channel, r)).map(([pr, r]) => ({ pr, cwd: (r.first || r.pending || r).from || null }))));
function holdFirst(channel, pr, from, t, at) {
  chOf(channel).prs[pr] = { count: 0, head: null, pending: null, waits: false, from, first: { from, dev: t ? t.id : null, at } };
  save();
  pipeline.soon(pr, from);
  say(channel, 'PR ' + number(pr) + ' is open. Its review starts once ' + (pipeline.on() ? 'its pipeline passes.' : 'low-load mode ends.'), 'wait');
}
function queueFirst(channel, pr, from, t, at = Date.now()) {
  if (pipeline.on() || lowLoad.on()) holdFirst(channel, pr, from, t, at); else firstReview(channel, pr, { from, dev: t ? t.id : null, at });
}
const startingIn = (channel) => startingOf(channel).length;
const deskFree = (channel) => terminal.workersOf(channel) + startingIn(channel) < terminal.workerDesks();
const byWait = ([, a], [, b]) => ((a.first && a.first.at) || 0) - ((b.first && b.first.at) || 0);
function firstReviews(channel, c: Channel) {
  for (const [pr, r] of Object.entries(c.prs).sort(byWait)) {
    if (!r.first || starting.has(channel + ' ' + pr)) continue;
    if (!r.first.asked && !switchesOf(channel).auto) { delete c.prs[pr]; delivery.drop(channel, 'pipeline ' + pr); save(); continue; }
    if (lowLoad.on() && !r.first.asked) continue;
    if (r.first.desk ? !deskFree(channel) : Date.now() < (r.first.notBefore || 0)) continue;
    if (deskFree(channel) && hooks.autopilotView.fn.owed(channel)) continue;
    if (r.first.desk && !deskTurn(channel, pr, r)) continue;
    if (!passes(channel, pr, r, r.first, null) || !r.first) continue;
    firstReview(channel, pr, r.first);
  }
}

const deskWaitOf = (r) => (r.first && r.first.desk ? r.first : r.pending && r.pending.desk ? r.pending : null);
function followUpReady(channel, pr, r) {
  if (!r.pending || r.first) return true;
  const terms = terminal.all(channel).map((t) => ({ id: t.id, sessionId: t.sessionId, running: true, state: t.state, role: isReviewer(t) ? 'reviewer' : t.role, pr: t.reviewOf || t.pr }));
  return followUps(new Map([[pr, r.pending]]), terms, { [pr]: r.count }, Date.now(), MAX_AUTO_REVIEWS()).start.length > 0;
}
function deskQueue(channel) {
  const c = store[channel];
  if (!c || !c.prs) return [];
  return Object.entries(c.prs).filter(([pr, r]) => deskWaitOf(r) && !starting.has(channel + ' ' + pr) && followUpReady(channel, pr, r))
    .sort(([, a], [, b]) => (deskWaitOf(a).at || 0) - (deskWaitOf(b).at || 0)).map(([pr]) => pr);
}
function deskTurn(channel, pr, r) {
  if (!deskWaitOf(r)) return true;
  const free = terminal.workerDesks() - terminal.workersOf(channel) - startingIn(channel);
  const i = deskQueue(channel).indexOf(pr);
  return i < 0 || i < free;
}
function waiting(channel) {
  const c = store[channel];
  if (!c || !c.prs) return [];
  const at = (r) => ((r.first || r.pending).at || 0);
  return Object.entries(c.prs).filter(([pr, r]) => (r.first || r.pending) && !r.why && !r.failed && !r.waits && !starting.has(channel + ' ' + pr))
    .sort(([, a], [, b]) => at(a) - at(b)).map(([pr]) => pr);
}
function canStartNow(channel, pr) {
  const r = recOf(channel, pr);
  return !r || r.first || !r.pending ? true : followUpReady(channel, pr, r);
}
const startingOf = (channel) => [...starting].filter((k) => k.startsWith(channel + ' ')).map((k) => k.slice(channel.length + 1));
const unposted = (channel, pr) => terminal.all(channel).some((t) => !t.exited && isReviewer(t) && samePr(t.reviewOf || t.pr, pr) && !t.posted);
const owesReview = (channel, pr) => { const r = recOf(channel, pr); return !!(r && (r.first || r.pending)) || starting.has(channel + ' ' + pr) || unposted(channel, pr); };
const unpostedLive = (channel, pr) => terminal.all(channel).some((t) => !t.exited && isReviewer(t) && samePr(t.reviewOf || t.pr, pr) && !t.posted && livenessOf(t, Date.now()).state !== 'gone');
const heldFor = (channel, pr) => { const r = recOf(channel, pr); return !!(r && r.pending && r.why && !r.failed && !r.waits); };
function owes(channel, pr) { return starting.has(channel + ' ' + pr) || unpostedLive(channel, pr) || waiting(channel).includes(pr) || heldFor(channel, pr); }
const deadlocks = new Map(), endingSince = new WeakMap();
const DESKS_LISTED = 9;
function noDeskNote(prName, holders) {
  const desks = holders.map((h) => h.name + ' (' + h.role + (h.task ? ', task ' + h.task : '') + '): ' + h.why);
  const held = desks.slice(0, DESKS_LISTED).join('; ') + (desks.length > DESKS_LISTED ? '; and ' + (desks.length - DESKS_LISTED) + ' more' : '');
  return 'No desk is free for the review of PR ' + prName + ', and the relay may stop no session for it. Stop one yourself. The desks: ' + (held || 'none') + '.';
}
function makeRoom(channel, now) {
  const queue = deskQueue(channel);
  if (!queue.length || deskFree(channel)) { deadlocks.delete(channel); return; }
  const ending = terminal.all(channel).filter((t) => !t.exited && t.stopped);
  for (const t of ending) if (!endingSince.has(t)) endingSince.set(t, now);
  if (ending.some((t) => now - endingSince.get(t) < ENDING_WAIT)) return;
  const pr = queue[0], rec = recOf(channel, pr);
  const row = floorModule.freeForReview(channel, now, (p) => owesReview(channel, p), 'for the review of PR ' + number(pr));
  if (row) {
    deadlocks.delete(channel);
    rec.freed = 'The relay stopped ' + row.name + ' (' + row.role + (row.task ? ', task ' + row.task : '') + ') to free a desk for its review: ' + row.why + '.';
    save();
    say(channel, 'The relay stopped ' + row.name + ' (' + row.role + (row.task ? ', task ' + row.task : '') + ') to free a desk for the review of PR ' + number(pr) + ': ' + row.why + '.', 'wait');
    hooks.autopilotView.fn.freed(channel, pr, rec.freed);
    return;
  }
  if (!deadlocks.has(channel) || deadlocks.get(channel).prs[0] !== pr) {
    say(channel, noDeskNote(number(pr), floorModule.holdersOf(channel, now, (p) => owesReview(channel, p))), 'off');
  }
  deadlocks.set(channel, { prs: queue, taken: terminal.workersOf(channel) });
}
function deadlockOf(channel) {
  const d = deadlocks.get(channel);
  return d && deskQueue(channel).length && !deskFree(channel) ? d : null;
}
function deskLine(channel, pr) {
  const r = recOf(channel, pr);
  if (!r || !deskWaitOf(r)) return null;
  const d = deadlockOf(channel);
  if (d && d.prs.includes(pr)) return 'Its review waits for a desk: all ' + d.taken + ' are taken, and the relay may stop none of them.';
  return r.freed || 'Its review waits for a desk.';
}

const devOf = (channel, pr) => terminal.all(channel).find((t) => !t.exited && !isReviewer(t) && samePr(prOf(channel, t), pr)) || null;
const checkingMain = new Set(), ownChanged = new Map();
const gitIn = (cwd) => (args): Promise<string> => new Promise((resolve, reject) => execFile('git', args, { cwd, timeout: 15000 }, (e, out) => (e ? reject(e) : resolve(out))));
async function checkMainMerge(channel, pr, rec, from, head, git = gitIn(from)) {
  try { await git(['fetch', '-q', 'origin', 'main']); } catch (e) { ownChanged.set(pr, head); return; }
  const same = await mainMerge.sameOwnChanges(git, rec.head, head, 'origin/main');
  if (!same || rec.head === head || !recOf(channel, pr)) { ownChanged.set(pr, head); return; }
  (rec.covers || (rec.covers = {}))[rec.head] = head;
  mainMerge.noteMerge(rec, head);
  rec.queued = head; rec.reviewedAt = Date.now();
  save();
  say(channel, 'PR ' + number(pr) + ' got a merge of main and its own changes are the same, so no review started: ' + mainMerge.roundsLine(rec.count || 0, rec.mainMerges) + '.');
}
const reviewing = (channel, pr) => starting.has(channel + ' ' + pr) || briefing.has(channel + ' ' + pr) || terminal.all(channel).some((t) => !t.exited && isReviewer(t) && samePr(t.reviewOf || t.pr, pr));
function owedFollowUps(channel, c: Channel, o: Record<string, any> = {}) {
  if (!(o.on === undefined ? pipeline.on() : o.on)) return [];
  const follows = followsPushes(channel), max = MAX_AUTO_REVIEWS(), checks = [];
  for (const [pr, rec] of Object.entries(c.prs)) {
    const seen = (o.seen || pipeline.of)(pr);
    if (seen && (seen.open === false) !== !!rec.closed) { if (seen.open === false) rec.closed = true; else delete rec.closed; save(); }
    const owed = followUpOwed(rec, seen, { follows, reviewing: reviewing(channel, pr), max });
    if (owed === 'person') { waitOnPerson(channel, pr); continue; }
    if (owed !== 'review') continue;
    const dev = devOf(channel, pr), task = tasks.list(channel).find((x) => x.pr === pr);
    const from = (dev && dev.cwd) || rec.from || (task && task.repo);
    if (!from) continue;
    if (ownChanged.get(pr) !== seen.head) {
      const key = channel + ' ' + pr + ' ' + seen.head;
      if (!checkingMain.has(key)) { checkingMain.add(key); checks.push(checkMainMerge(channel, pr, rec, from, seen.head, o.git ? o.git(from) : undefined).finally(() => checkingMain.delete(key))); }
      continue;
    }
    rec.pending = { from, dev: dev ? dev.id : null, session: dev ? dev.sessionId : null, at: Date.now(), tries: 0 };
    rec.queued = seen.head; rec.why = null; retried(channel, pr, rec);
    save();
  }
  return checks;
}

function tick() {
  if (!ctx || pause.isPaused()) return;
  for (const [channel, c] of Object.entries(store)) {
    if (!c || !c.prs) continue;
    firstReviews(channel, c);
    owedFollowUps(channel, c);
    const pending = new Map(Object.entries(c.prs).filter(([pr, r]) => r.pending && !starting.has(channel + ' ' + pr)).map(([pr, r]) => [pr, r.pending]));
    if (!pending.size) continue;
    if (!followsPushes(channel)) {
      for (const [pr, p] of pending) if (!p.watch) { c.prs[pr].pending = null; delete c.prs[pr].queued; pending.delete(pr); }
      save();
      if (!pending.size) continue;
    }
    const terms = terminal.all(channel).map((t) => ({ id: t.id, sessionId: t.sessionId, running: true, state: t.state, role: isReviewer(t) ? 'reviewer' : t.role, pr: t.reviewOf || t.pr }));
    const counts = Object.fromEntries(Object.entries(c.prs).map(([pr, r]) => [pr, r.count]));
    const { start, full } = followUps(pending, terms, counts, Date.now(), MAX_AUTO_REVIEWS());
    for (const pr of full) waitOnPerson(channel, pr);
    for (const s of lowLoad.on() ? [] : start) {
      const rec = c.prs[s.pr];
      if (!passes(channel, s.pr, rec, rec.pending, rec.pending.same ? null : rec.head) || !rec.pending) continue;
      if (deskFree(channel) && deskTurn(channel, s.pr, rec)) followUp(channel, s.pr, s.from); else needsDesk(channel, s.pr, rec, rec.pending);
    }
  }
  for (const channel of Object.keys(store)) makeRoom(channel, Date.now());
}

function queueSame(channel, rec, { from, dev, session }) {
  rec.pending = { from, dev, session, at: Date.now(), tries: 0, watch: true, same: true };
  rec.queued = rec.head; rec.why = null;
  save();
}
function oweReply(channel, t) {
  const pr = prOf(channel, t), rec = pr && recOf(channel, pr);
  if (!rec || !rec.replied || !terminal.ENABLED || !ctx) return;
  const v = hooks.autopilotView.fn.verdictOf(channel, pr), seen = pipeline.on() ? pipeline.of(pr) : null;
  if (rec.replied !== rec.head || !v || v.kind !== 'fix' || v.commit !== rec.head) { delete rec.replied; save(); return; }
  if (seen && seen.head && seen.head !== rec.head) return;
  delete rec.replied;
  if (reviewing(channel, pr) || !switchesOf(channel).auto || rec.first || rec.pending || rec.waits || rec.failed) { save(); return; }
  if ((rec.count || 0) >= MAX_AUTO_REVIEWS()) { waitOnPerson(channel, pr); return; }
  queueSame(channel, rec, { from: t.cwd || rec.from, dev: t.id, session: t.sessionId });
  say(channel, 'The Dev of PR ' + number(pr) + ' answered the review with a reply and no push. A follow-up review of the same commit is owed.', 'wait');
}

function noteHook(channel, ev) {
  if (!terminal.ENABLED || !ev || !ctx) return;
  const t = sessionOf(channel, ev);
  if (t && isReviewer(t)) return;
  if (ev.pr_url && PR_URL.test(ev.pr_url)) {
    if (t) opened.set(t.id, ev.pr_url);
    const from = ev.cwd || (t && t.cwd), pr = ev.pr_url, at = Date.now();
    const owed = () => from && switchesOf(channel).auto && !recOf(channel, pr);
    const task = tasks.ofHook(channel, ev);
    if (owed() && t && task && task.branch && task.pr !== pr) {
      tasks.headOf(task, pr).then((other) => {
        if (other) ctx.log('No review of ' + pr + ' from the hook: its branch is ' + other + ', not ' + task.branch + '.');
        else if (owed()) queueFirst(channel, pr, from, t, at);
      }).catch((e) => ctx.log('No review of ' + pr + ': ' + e.message));
    } else if (owed() && t) queueFirst(channel, pr, from, t, at);
    else if (owed()) {
      checkouts.roomKnows(channel, pr).then((known) => {
        if (!known) ctx.log('PR ' + pr + ' is not of a repo the room works in, so it gets no automatic review.');
        else if (owed()) queueFirst(channel, pr, from, null, at);
      }).catch((e) => ctx.log('No review of ' + pr + ': ' + e.message));
    }
  }
  if (t && ev.posted && ev.posted.kind === 'comment' && ev.posted.url) {
    const pr = prOf(channel, t), rec = pr && recOf(channel, pr);
    if (rec && rec.head && ev.posted.url.startsWith(pr + '#') && ev.posted.marked !== false) { rec.replied = rec.head; save(); }
  }
  if (t && ev.edited && ev.edited.repo && ev.edited.pr) {
    const pr = prOf(channel, t), rec = pr && recOf(channel, pr);
    if (rec && rec.head && pr.toLowerCase().endsWith('/' + String(ev.edited.repo).toLowerCase() + '/pull/' + ev.edited.pr) && ev.edited.marked !== false) { rec.replied = rec.head; save(); }
  }
  if (t && ['Stop', 'StopFailure'].includes(ev.hook_event_name)) oweReply(channel, t);
  if (ev.pushed && t) {
    const pr = prOf(channel, t), rec = pr && recOf(channel, pr);
    if (rec) delete rec.replied;
    if (rec && rec.first) { rec.first.dev = t.id; save(); pipeline.soon(pr, t.cwd); }
    else if (rec && followsPushes(channel) && pipeline.on()) { rec.from = t.cwd; save(); pipeline.soon(pr, t.cwd); }
    else if (rec && followsPushes(channel)) { rec.from = t.cwd; rec.pending = { from: t.cwd, dev: t.id, session: t.sessionId, at: Date.now(), tries: 0 }; rec.why = null; retried(channel, pr, rec); save(); }
  }
  tick();
}

hooks.reviewSeen((channel, pr, commit) => {
  const c = chOf(channel);
  const rec = c.prs[pr] || (c.prs[pr] = { count: 0, head: null, pending: null, waits: false });
  rec.head = commit; rec.reviewedAt = Date.now(); delete rec.freed;
  if (rec.failed) { delete rec.failed; delivery.drop(channel, 'review-limit ' + pr); }
  if (!starting.has(channel + ' ' + pr)) { rec.waits = false; delete rec.first; rec.why = null; delivery.drop(channel, 'review-limit ' + pr); delivery.drop(channel, 'pipeline ' + pr); }
  save();
});

hooks.workAdds((channel, t, work) => {
  if (isReviewer(t)) return work;
  const pr = (work && work.pr) || opened.get(t.id);
  const rec = pr && recOf(channel, pr);
  if (!rec || !(rec.waits || rec.failed)) return work;
  return Object.assign({ role: null, ticket: null, ticketAt: null, label: null }, work, { pr, reviewWaits: true });
});

const refuse = (status, error, message) => [status, { ok: false, error, message }];
async function leadReview(channel, body, agent) {
  if (!config.get('leadReviews') && !hooks.autopilotView.fn.follows(channel)) return refuse(403, 'forbidden', 'The person has not let the Lead start reviews. They turn it on with Let the Lead start reviews in Settings, or turn on Autopilot. Until then, tell them which PR needs a review, so they press Get a review. Never review it in your own session.');
  if (!agent.lead || !terminal.all(channel).includes(agent)) return refuse(403, 'forbidden', 'This session is no longer running as the Lead.');
  const pr = String((body && body.pr) || '').trim();
  if (!PR_URL.test(pr)) return refuse(400, 'bad_pr', 'A PR link looks like https://github.com/owner/repo/pull/1.');
  const task = tasks.list(channel).find((x) => x.pr === pr);
  if (!task) return refuse(404, 'not_a_task', pr + ' is not the PR of any task on the Board, so the relay does not review it. The person can press Get a review.');
  if (reviewing(channel, pr)) return refuse(409, 'reviewing', 'A reviewer is already reviewing ' + pr + '. Wait for it to post.');
  if (!deskFree(channel)) return refuse(409, 'full', 'No desk is free for a reviewer. Wait for one, or stop a session that is done.');
  const c = chOf(channel), max = MAX_AUTO_REVIEWS();
  if (((c.prs[pr] && c.prs[pr].count) || 0) >= max) return refuse(409, 'limit', pr + ' has had ' + max + ' reviews the relay started, the limit for one PR. Its next review is the person\'s: tell them, so they review it or press Get a review.');
  const fresh = !c.prs[pr], rec = c.prs[pr] || (c.prs[pr] = { count: 0, head: null, pending: null, waits: false });
  const dev = devOf(channel, pr), from = (dev && dev.cwd) || rec.from || task.repo;
  rec.count = (rec.count || 0) + 1; rec.from = from;
  const held = { first: rec.first, pending: rec.pending };
  delete rec.first; rec.pending = null; rec.why = null;
  save();
  const lessons = lessonsFor(channel, pr);
  const out = await startReview(channel, { from, pr, prompt: prBrief(pr) + hooks.autopilotView.fn.ask(channel) + lessons.text, lessons: lessons.ids, by: 'Lead' });
  if (out.ok) noteLessons(channel, pr, 'review', lessons.ids);
  if (!out.ok) {
    if (fresh && !rec.head && c.prs[pr] === rec) delete c.prs[pr];
    rec.count = Math.max(0, rec.count - 1);
    if (held.first && !rec.head) rec.first = held.first;
    if (held.pending && !rec.pending) rec.pending = held.pending;
    save();
    return refuse(out.error === 'full' ? 409 : 502, out.error || 'not_started', 'The review of ' + pr + ' did not start: ' + (out.message || 'the relay did not say why.'));
  }
  delivery.drop(channel, 'pipeline ' + pr);
  tasks.record(task, { type: 'review_asked', by: 'Lead' }); tasks.save();
  startedNews(channel, out, 'a review of PR ' + number(pr) + ' that the Lead asked for');
  ctx.log('The Lead asked for a review of ' + pr + ' (' + rec.count + ' of ' + max + ').');
  return [201, { ok: true, pr, reviewer: out.who || null, id: out.id, count: rec.count, max }];
}

async function startAny(channel, body) {
  const pr = String((body && body.pr) || '').trim();
  if (!PR_URL.test(pr)) return refuse(400, 'bad_pr', 'A PR link looks like https://github.com/owner/repo/pull/1.');
  const from = await checkouts.roomCloneFor(channel, pr);
  if (!from) return refuse(404, 'no_clone', pr + ' is of a repo the room has no clone of, so the relay does not review it.');
  const busy = () => reviewing(channel, pr) || owesReview(channel, pr) ? refuse(409, 'reviewing', pr + ' is under review, or its review waits to start.') : null;
  const done = () => { const r = recOf(channel, pr); return r && (r.count || r.head) ? refuse(409, 'reviewed', pr + ' has been reviewed already. Its next review comes with a push, or from Get a review.') : null; };
  const early = busy() || done();
  if (early) return early;
  let view;
  try { view = await door.pr(pr, from, { fresh: true }); } catch (e) { return refuse(502, 'gh_failed', 'GitHub did not say whether ' + pr + ' is open: ' + oneLine(e.message, 200)); }
  if (!view || view.state !== 'OPEN') return refuse(409, 'closed', pr + ' is not open, so the relay does not review it.');
  const max = MAX_AUTO_REVIEWS();
  if (max < 1) return refuse(409, 'limit', 'The limit for one PR is ' + max + ' reviews the relay starts.');
  const again = busy() || done();
  if (again) return again;
  const held = { from, dev: null, at: Date.now(), asked: true };
  if (pipeline.on()) {
    holdFirst(channel, pr, from, null, held.at);
    chOf(channel).prs[pr].first.asked = true;
    save();
  } else firstReview(channel, pr, held).catch((e) => ctx.log('No review of ' + pr + ': ' + e.message));
  ctx.log('The person asked for a review of ' + pr + '.');
  return [202, { ok: true, pr, max }];
}

function view(channel) {
  const c = chOf(channel), s = switchesOf(channel);
  const prs = Object.entries(c.prs).map(([pr, r]) => ({ pr, count: r.count, mainMerges: r.mainMerges || 0, head: r.head, pending: !!r.pending, waits: !!r.waits, held: !!r.first, desk: !!(r.first && r.first.desk), failed: r.failed || null, pipeline: (r.first || r.pending) && pipeline.on() ? pipeline.summary(pr) : null, why: r.why || null }));
  return { ok: true, auto: s.auto, again: s.again, max: MAX_AUTO_REVIEWS(), prs, news: news.get(channel) || [] };
}
async function handle(req, res, channel, rest, rctx) {
  if (!/^\/reviews(\/|$)/.test(rest)) return false;
  const lead = rest === '/reviews/lead' && req.method === 'POST';
  const start = rest === '/reviews/start' && req.method === 'POST';
  if (!lead && !start && (rest !== '/reviews' || !['GET', 'POST'].includes(req.method))) { rctx.problem(res, 404, 'not_found', 'Unknown reviews route.'); return true; }
  const deny = localOnly(req, rctx.port);
  if (deny) { rctx.problem(res, 403, 'local_only', deny); return true; }
  if (!terminal.ENABLED) { rctx.problem(res, 404, 'terminal_off', 'Automatic reviews need the terminal. Start the relay with bun run office, or with RELAY_TERMINAL=1.'); return true; }
  if (lead) {
    if (!rctx.agent) { rctx.problem(res, 403, 'forbidden', 'Only the Lead asks here, with ticket.ts review. Press Get a review on a session instead.'); return true; }
    const [status, out] = await leadReview(channel, await rctx.readJson(req), rctx.agent);
    rctx.send(res, status, out);
    return true;
  }
  if (start) {
    if (rctx.agent) { rctx.problem(res, 403, 'person_only', 'Only the person starts a review of any open PR, with their key.'); return true; }
    const [status, out] = await startAny(channel, await rctx.readJson(req));
    rctx.send(res, status, out);
    return true;
  }
  if (req.method === 'POST') {
    const body = await rctx.readJson(req), c = chOf(channel);
    for (const k of ['auto', 'again']) {
      if (body[k] === undefined) continue;
      if (typeof body[k] !== 'boolean') { rctx.problem(res, 400, 'bad_param', '"' + k + '" is true or false.'); return true; }
      c[k] = body[k];
      rctx.log((k === 'auto' ? 'Review PRs automatically' : 'Review again after each push') + ' is ' + (body[k] ? 'on' : 'off') + ' on ' + channel);
    }
    if (!followsPushes(channel)) for (const r of Object.values(c.prs)) if (r.pending && !r.pending.watch) { r.pending = null; delete r.queued; }
    save();
  }
  rctx.send(res, 200, view(channel));
  return true;
}

function begin(relayCtx) {
  ctx = relayCtx;
  pipeline.begin();
  setInterval(tick, TICK).unref();
}

function retried(channel, pr, rec) {
  if (!rec.failed) return;
  delete rec.failed;
  delivery.drop(channel, 'review-limit ' + pr);
}
function stateOf(channel, pr) {
  const r = recOf(channel, pr), running = reviewing(channel, pr);
  if (!r) return switchesOf(channel).auto ? (running ? { head: null, running } : null) : { head: null, running, off: true };
  return { head: r.head || null, running, waits: !!r.waits, failed: !!r.failed, held: !!(r.first || r.pending), off: !switchesOf(channel).auto, red: r.red || null };
}
function owesFirst(channel, pr) {
  return !!ctx && terminal.ENABLED && PR_URL.test(pr) && switchesOf(channel).auto && !reviewing(channel, pr) && !recOf(channel, pr);
}
function owesFollowUp(channel, pr, head) {
  const rec = recOf(channel, pr);
  return !!ctx && terminal.ENABLED && PR_URL.test(pr) && switchesOf(channel).auto && !reviewing(channel, pr) && !!rec && !!rec.head && !!head && rec.head !== head && !rec.first && !rec.pending && !rec.waits && !rec.failed;
}
function owe(channel, pr, { from, dev, head }) {
  if (!terminal.ENABLED || !ctx || !PR_URL.test(pr) || !from) return 'no review: nothing to make its checkout from';
  if (reviewing(channel, pr)) return 'a review runs';
  if (!switchesOf(channel).auto) return 'Review PRs automatically is off';
  const rec = recOf(channel, pr);
  if (!rec) {
    queueFirst(channel, pr, from, dev);
    return 'its first review';
  }
  if (rec.first || rec.pending) return 'a review waits to start';
  if (rec.head === head) return 'a review read it';
  if (rec.waits || rec.failed) return 'its next review is the person\'s';
  if ((rec.count || 0) >= MAX_AUTO_REVIEWS()) { waitOnPerson(channel, pr); return 'its automatic reviews are used up'; }
  rec.pending = { from, dev: dev ? dev.id : null, session: dev ? dev.sessionId : null, at: Date.now(), tries: 0, watch: true };
  rec.queued = head; rec.from = from; rec.why = null;
  save();
  return 'a follow-up review';
}

function oweAnswer(channel, pr, { from, dev, head }) {
  const rec = recOf(channel, pr), v = hooks.autopilotView.fn.verdictOf(channel, pr);
  if (!terminal.ENABLED || !ctx || !PR_URL.test(pr) || !from) return 'no review: nothing to make its checkout from';
  if (!rec || !rec.head || rec.head !== head || !v || v.kind !== 'fix' || v.commit !== head) return 'no review of this commit asked for fixes';
  if (reviewing(channel, pr)) return 'a review runs';
  if (!switchesOf(channel).auto) return 'Review PRs automatically is off';
  if (rec.first || rec.pending) return 'a review waits to start';
  if (rec.waits || rec.failed) return 'its next review is the person\'s';
  if ((rec.count || 0) >= MAX_AUTO_REVIEWS()) { waitOnPerson(channel, pr); return 'its automatic reviews are used up'; }
  queueSame(channel, rec, { from, dev: dev ? dev.id : null, session: dev ? dev.sessionId : null });
  return 'a follow-up review of the same commit';
}
function answerOf(channel, pr) {
  const rec = recOf(channel, pr);
  return rec ? { head: rec.head || null, reviewedAt: rec.reviewedAt || 0, limit: (rec.count || 0) >= MAX_AUTO_REVIEWS() } : null;
}

hooks.taskEvents.on('found', (channel, task) => {
  if (recOf(channel, task.pr)) { if (ctx) ctx.log('PR ' + task.pr + ' found by its branch already has a review record.'); return; }
  const dev = terminal.find(channel, task.owner && task.owner.terminal);
  const what = owe(channel, task.pr, { from: (dev && dev.cwd) || task.worktree || task.repo, dev, head: null });
  if (ctx) ctx.log('PR ' + task.pr + ' found by its branch: ' + what + '.');
});

function deskOf(channel, pr) {
  const r = pr && recOf(channel, pr);
  const desk = !!(r && deskWaitOf(r)), retry = !desk && !!(r && r.first && r.first.tries);
  return r ? { followUp: !!(r.head && r.pending && !r.failed && !r.waits), count: r.count || 0, waits: !!r.waits, held: !desk && !retry && !!(r.first || (r.pending && r.why)), desk, retry, failed: !!r.failed } : null;
}

function reviewCounted(channel, pr) {
  const rec = recOf(channel, pr);
  if (rec && (rec.empties || rec.emptyWhy)) { delete rec.empties; delete rec.emptyWhy; save(); }
}
function reviewEmpty(channel, pr, fault = null) {
  const rec = recOf(channel, pr);
  if (!rec) return false;
  rec.empties = (rec.empties || 0) + 1;
  if (fault) rec.emptyWhy = oneLine(fault, 300);
  const message = 'the review came back empty' + (rec.emptyWhy ? ': ' + rec.emptyWhy : '.');
  if (rec.empties >= 2) { gaveUp(channel, pr, rec, 'empty', { message }); return false; }
  if (rec.first || rec.pending) { save(); say(channel, 'The review of PR ' + number(pr) + ' came back empty. A review already waits to start.', 'wait'); return true; }
  const dev = devOf(channel, pr), from = (dev && dev.cwd) || rec.from;
  if (!from) { gaveUp(channel, pr, rec, 'empty', { message }); return false; }
  rec.pending = { from, dev: dev ? dev.id : null, session: dev ? dev.sessionId : null, at: Date.now(), tries: 0, watch: true, again: true };
  rec.why = null;
  save();
  say(channel, 'The review of PR ' + number(pr) + ' came back empty. A new review starts.', 'wait');
  return true;
}

const refusedOf = (channel, pr) => { const r = pr && recOf(channel, pr); return r ? { head: r.head || null, refused: r.refused || null } : null; };
function reviewRefused(channel, pr, move) {
  const rec = recOf(channel, pr);
  if (!rec) return false;
  rec.refused = move.refused;
  const dev = devOf(channel, pr), from = (dev && dev.cwd) || rec.from;
  if (move.act === 'hand' || !from) {
    rec.failed = oneLine(move.why || 'Auto mode refused its reviewer, and the relay has nothing to start a new review from. Press Get a review on its session.', 300);
    rec.pending = null;
    save();
    say(channel, 'The reviewer of PR ' + number(pr) + ' was refused by auto mode. ' + rec.failed, 'off');
    return false;
  }
  const queued = !rec.first && !rec.pending;
  if (queued) rec.pending = { from, dev: dev ? dev.id : null, session: dev ? dev.sessionId : null, at: Date.now(), tries: 0, watch: true, again: true, ...(move.refused.alone ? { alone: true } : {}) };
  if (!queued && rec.pending && move.refused.alone) rec.pending.alone = true;
  rec.why = null;
  save();
  if (!queued) { say(channel, 'Auto mode refused the reviewer of PR ' + number(pr) + '. A review already waits to start.', 'wait'); return true; }
  say(channel, 'Auto mode refused the reviewer of PR ' + number(pr) + '. A new review of the same commit starts.', 'wait');
  return true;
}

const failedOf = (channel, pr) => { const r = pr && recOf(channel, pr); return (r && r.failed) || null; };

function setSwitch(channel, k, on) {
  const c = chOf(channel);
  c[k] = on;
  if (!followsPushes(channel)) for (const r of Object.values(c.prs)) if (r.pending && !r.pending.watch) { r.pending = null; delete r.queued; }
  save();
}

function coverUpdate(channel, pr, from, to) {
  const rec = recOf(channel, pr);
  if (!rec || !from || !to || from === to) return false;
  (rec.covers || (rec.covers = {}))[from] = to;
  mainMerge.noteMerge(rec, to);
  rec.queued = to; rec.reviewedAt = Date.now();
  save();
  return true;
}
const coveredHeadExport = (channel, pr, commit) => mainMerge.coveredHead(recOf(channel, pr), commit);
const ownChangedAtExport = (pr) => ownChanged.get(pr);
export { ALONE, replyBrief, oweAnswer, answerOf, noDeskNote, devOf, owesReview, firstReviews, chOf, setSwitch, switchesOf, handle, noteHook, begin, useAutopilot, deskOf, stateOf, owe, owesFirst, owesFollowUp, owes, noReview, giveReview, waiting, canStartNow, startingOf, deskQueue, deskLine, deadlockOf, failedOf, reviewCounted, reviewEmpty, reviewRefused, refusedOf, checkMainMerge, coverUpdate, owedFollowUps, selfReviewHolds, unbuiltHolds, selfReviewOverdue, selfReviewCalledSince, selfReviewWaits, ownCommitAt, lookedUp, passes, coveredHeadExport as coveredHead, ownChangedAtExport as ownChangedAt, startAny };
