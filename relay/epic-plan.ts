// Epics: tickets that share one integration branch (constitution articles 2 and 11, the epic line). A plain set of functions with no
// side effects and no clock of its own, so the tests run them with the facts they hand them. relay/epics.ts keeps the epics, runs git
// and gh, and acts on the answers here.
//
// An epic is { id, name, branch, repo, from, tickets: [ticket ids], state: 'open' | 'landed', landing: null | { url, number },
// conflict: null | { why }, red: null | { workflow, url }, createdAt }. How it works:
//   - The person makes it with a name and at least two tickets (createProblem). The relay cuts branch epic/<id>-<name> from the tickets'
//     base (main) and writes it as the base of each ticket, so a Dev starts from the epic branch and opens its PR against it, and each
//     ticket keeps its own PR, review and merge (who may merge it does not change). A ticket is in at most one open epic.
//   - A ticket whose task is done on the epic branch (mergedTo) is merged to the epic, not done: it stays Started and carries
//     mergedToEpic = the epic's id (relay/epics.ts decorate). holdsDone is true until the landing PR merges, so the ticket cannot
//     reach Done before that.
//   - For a ticket in the same epic, a blocker merged to the epic is settled (settledIn, used by relay/blockers.ts). A blocker outside the
//     epic still has to be done on main.
//   - landingStep: when every ticket is merged to the epic and there is no landing PR, the relay opens one from the epic branch to main,
//     its body listing each ticket and its PR (landingBody). The relay keeps the branch current by merging main into it, never a rebase
//     (syncStep). A conflict or a red run on the epic branch is a Needs you item, as a red main is.
//   - Only the person merges the landing PR (landingRefused): the Lead's merge rung does not cover it, and Autopilot and the PR watch act on
//     the PRs of tasks, never on this one. It waits on Needs you (itemsOf) until it merges, and then the epic is landed and its
//     tickets close as any done ticket does. A landing PR the person closed is not opened again: Needs you says so.
//
//   slug(name), branchOf(id, name)        the branch name: epic/<id>-<name as letters, digits and dashes>.
//   createProblem(name, ids, epics, all)  null, or { error, message } for a name that is empty, fewer than two tickets, a ticket that is not
//                                         in Triage or Ready, is in another open epic, or a repo or base that differs.
//   ofTicket(epics, id)                   the open epic that holds the ticket, or null.
//   mergedTo(epic, task)                  true when the task's PR merged into the epic branch.
//   holdsDone(epic)                       true while the epic is open: its tickets stay out of Done.
//   settledIn(ticket, blocker)            the blocker is merged to the epic the ticket is in.
//   landingStep(epic, facts)              { act: 'open' | 'wait' | 'landed' | 'closed' | 'none', why }.
//   syncStep(facts)                       { act: 'merge-main' | 'none' }: merge the base in when the branch is behind it. A conflict is tried again at
//                                         each pass, so it clears once the person merged the base into the branch.
//   landingRefused(epics, ref)            true when ref (a PR number or link) is the landing PR of an epic, whoever asks.
//   itemsOf(epics)                        the Needs you items: [{ id, kind: 'epic', line }], for a conflict, a red run, a rejected ticket (which keeps the epic from landing) and the landing PR.
import { oneLine } from './clean.ts';

const MIN_TICKETS = 2;
const SLUG_MAX = 40;

const slug = (name) => oneLine(name, 200).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/g, '');
const branchOf = (id, name) => 'epic/' + id + (slug(name) ? '-' + slug(name) : '');

const open = (epics) => (epics || []).filter((e) => e && e.state === 'open');
const ofTicket = (epics, id) => open(epics).find((e) => e.tickets.includes(String(id))) || null;

function createProblem(name, ids, epics, all) {
  if (!slug(name)) return { error: 'bad_name', message: 'Name the epic with letters or digits.' };
  const list = [...new Set((ids || []).map(String))];
  if (list.length < MIN_TICKETS) return { error: 'bad_tickets', message: 'An epic holds at least ' + MIN_TICKETS + ' tickets.' };
  const found = list.map((id) => (all || []).find((t) => t.id === id));
  const missing = list.filter((id, i) => !found[i]);
  if (missing.length) return { error: 'no_ticket', message: 'No ticket ' + missing.join(', ') + '.' };
  const started = found.filter((t) => !['triage', 'ready'].includes(t.status));
  if (started.length) return { error: 'not_open', message: started.map((t) => t.id).join(', ') + ' is already started, done, parked or rejected, so its base cannot move. Only Triage and Ready tickets join an epic.' };
  const taken = list.filter((id) => ofTicket(epics, id));
  if (taken.length) return { error: 'in_epic', message: taken.join(', ') + ' is in another open epic. A ticket belongs to at most one.' };
  if (new Set(found.map((t) => t.repo)).size > 1) return { error: 'bad_repo', message: 'The tickets of an epic are all in one repo.' };
  if (new Set(found.map((t) => t.base || 'main')).size > 1) return { error: 'bad_base', message: 'The tickets of an epic all start from one base branch.' };
  return null;
}

const mergedTo = (epic, task) => !!epic && !!task && task.state === 'done' && !!task.pr && task.base === epic.branch;
const holdsDone = (epic) => !!epic && epic.state === 'open';
const settledIn = (ticket, blocker) => !!ticket && !!blocker && !!ticket.epic && blocker.mergedToEpic === ticket.epic;

const numberOf = (ref) => String(ref || '').trim().replace(/^#/, '').split('/').pop();

function landingStep(epic, facts) {
  if (!epic || epic.state !== 'open') return { act: 'none', why: 'The epic is not open.' };
  const landing = facts && facts.landing;
  if (landing) {
    if (landing.state === 'MERGED') return { act: 'landed', why: 'The landing PR merged.' };
    if (landing.state === 'CLOSED') return { act: 'closed', why: 'The landing PR was closed without merging.' };
    return { act: 'wait', why: 'The landing PR waits for you to merge it.' };
  }
  const left = epic.tickets.filter((id) => !(facts && facts.merged && facts.merged[id]));
  if (left.length) return { act: 'wait', why: left.join(', ') + ' not merged to the epic yet.' };
  return { act: 'open', why: 'Every ticket is merged to the epic branch.' };
}

const syncStep = (facts) => (facts && facts.behind ? { act: 'merge-main' } : { act: 'none' });

const landingRefused = (epics, ref) => {
  const n = numberOf(ref);
  return !!n && (epics || []).some((e) => e && e.landing && (String(e.landing.number) === n || e.landing.url === String(ref).trim()));
};

function landingBody(epic, rows) {
  const lines = rows.map((r) => '- #' + r.id + ' ' + oneLine(r.title, 120) + (r.pr ? ' (' + r.pr + ')' : ''));
  return 'Epic ' + epic.id + ': ' + oneLine(epic.name, 120) + '\n\nEvery ticket below merged into ' + epic.branch + ' with its own PR and review. This PR brings them to ' + (epic.from || 'main') + ' together. Only a person merges it.\n\n' + lines.join('\n') + '\n';
}

function itemsOf(epics) {
  const out = [];
  for (const e of open(epics)) {
    if (e.conflict) out.push({ id: 'epic-conflict ' + e.id, kind: 'epic', line: 'Epic ' + oneLine(e.name, 80) + ': merging ' + (e.from || 'main') + ' into ' + e.branch + ' conflicts (' + oneLine(e.conflict.why, 200) + '). Resolve it on the branch, then the relay keeps it current again.' });
    if (e.rejected && e.rejected.length) out.push({ id: 'epic-rejected ' + e.id, kind: 'epic', line: 'Epic ' + oneLine(e.name, 80) + ': ' + e.rejected.join(', ') + ' was rejected, so the epic cannot land. Reject the epic\'s other tickets, or put the ticket back, or take it out of the work by hand.' });
    if (e.red) out.push({ id: 'epic-red ' + e.id, kind: 'epic', line: 'Epic ' + oneLine(e.name, 80) + ': the newest run on ' + e.branch + ' is red (' + oneLine(e.red.workflow, 80) + ' ' + oneLine(e.red.url, 200) + ').' });
    if (e.landing && e.landingClosed) out.push({ id: 'epic-landing ' + e.id, kind: 'epic', line: 'Epic ' + oneLine(e.name, 80) + ': the landing PR ' + oneLine(e.landing.url, 200) + ' was closed without merging. The relay does not open another. Reopen it, or reject the tickets.' });
    else if (e.landing) out.push({ id: 'epic-landing ' + e.id, kind: 'epic', line: 'Epic ' + oneLine(e.name, 80) + ': every ticket is merged to ' + e.branch + '. Review the landing PR ' + oneLine(e.landing.url, 200) + ' and merge it yourself. The Lead does not merge it, and the tickets stay out of Done until you do.' });
  }
  return out;
}

export { slug, branchOf, createProblem, ofTicket, mergedTo, holdsDone, settledIn, landingStep, syncStep, landingRefused, landingBody, itemsOf, MIN_TICKETS };
