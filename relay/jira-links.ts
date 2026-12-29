// The PR of a ticket as a remote link on its Jira issue (ticket 2258, part 1). observe(channel, task, info) puts one remote link on the issue of the task's ticket
// through sink.putLink: the PR address, the PR title, the status (open, merged or closed), the branch and, once merged, the merge commit.
//   info    { title, state, branch, mergeCommit } read from GitHub by relay/tickets.ts (gh pr view). Any part may be missing: the title falls back to "PR <number>", the branch and
//           the commit are left out, and the status falls back to open, or to merged / closed from info.merged / the task's own end. A task with no PR or no ticket gives nothing.
//           files (the paths the PR changed) and facts (reviewer, fixVersion, reviewRounds, findingsFixed, tokens) go on the link as given, cleaned, for the Jira fields, components and fix version of relay/jira-facts.ts.
//   once    the link has the PR address as its id, so Jira updates the one link and never makes a second (relay/ticket-stores/jira.ts putLink). The last link sent for each task is also
//           kept in a file (RELAY_JIRA_LINKS_FILE), and the same link twice in a row is not sent again, also after a restart.
//   modes   the sink is the Jira store itself (through its write queue), or while Jira is the mirror { putLink: mirror.link } (relay/ticket-mirror.ts): the same link reaches Jira both ways.
//   safe    text goes through oneLine and the key scrub. observe never throws. A sink that refuses is logged, the link is not marked, and the next event tries again; the queue goes on (2253).
// Tests: relay/test/jira-links.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';

const PR = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/([1-9]\d{0,9})$/;
const text = (value: any, limit: number) => oneLine(scrub(String(value || '')), limit);

const FACT_TEXT = ['reviewer', 'fixVersion'], FACT_COUNT = ['reviewRounds', 'findingsFixed', 'tokens'];
function factsOf(given: any) {
  const out: Record<string, string | number> = {};
  for (const k of FACT_TEXT) if (given[k]) out[k] = text(given[k], 100);
  for (const k of FACT_COUNT) if (Number.isInteger(given[k]) && given[k] >= 0) out[k] = given[k];
  return out;
}

function linkOf(task: any, info: any = {}) {
  const match = PR.exec(task && task.pr || '');
  if (!match) return null;
  const given = String(info.state || '').toUpperCase();
  const status = info.merged || given === 'MERGED' ? 'merged' : given === 'CLOSED' || (!given && task.state === 'done' && !info.merged) ? 'closed' : 'open';
  const commit = info.mergeCommit && (info.mergeCommit.oid || info.mergeCommit);
  return {
    url: task.pr,
    title: text(info.title, 255) || 'PR ' + match[1],
    status,
    ...(info.branch ? { branch: text(info.branch, 200) } : {}),
    ...(Array.isArray(info.files) ? { files: info.files.map((f) => text(f, 300)).filter(Boolean).slice(0, 300) } : {}),
    ...(info.facts && typeof info.facts === 'object' ? { facts: factsOf(info.facts) } : {}),
    ...(status === 'merged' && typeof commit === 'string' && /^[0-9a-f]{7,64}$/i.test(commit) ? { mergeCommit: commit } : {})
  };
}

function create(options: { sink: any; file?: string; log?: Function }) {
  const file = options.file || state.file('jira-links.json', 'RELAY_JIRA_LINKS_FILE');
  const log = options.log || ((line: string) => console.error(line));
  const owns = claim(file);
  const last = new Map<string, string>(Object.entries(owns ? files.load(file, {}, files.isRecord) as Record<string, string> : {}).filter(([, v]) => typeof v === 'string'));
  const save = () => {
    if (!owns) return;
    try { files.save(file, Object.fromEntries(last)); } catch (e) { log('Could not save the Jira links file ' + file + ': ' + e.message); }
  };
  async function observe(channel: string, task: any, info: any = {}) {
    if (!task || !task.ticket || typeof options.sink.putLink !== 'function') return;
    const link = linkOf(task, info);
    if (!link) return;
    const slot = channel + '/' + task.ticket + ' ' + (task.ticketAt || '') + ' ' + link.url, key = JSON.stringify(link);
    if (last.get(slot) === key) return;
    const before = last.get(slot);
    last.set(slot, key);
    try {
      await options.sink.putLink(channel, task.ticket, link);
      save();
    } catch (e) {
      if (before === undefined) last.delete(slot); else last.set(slot, before);
      log('Could not put the PR link on ' + task.ticket + ' in Jira: ' + text(e && e.message, 200));
    }
  }
  return { observe };
}

export { create, linkOf };
