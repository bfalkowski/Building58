// The PR of a ticket as a remote link on its Jira issue (ticket 2258, part 1). observe(channel, task, info) puts one remote link on the issue of the task's ticket
// through sink.putLink: the PR address, the PR title, the status (open, merged or closed), the branch and, once merged, the merge commit.
//   info    { title, state, branch, mergeCommit } read from GitHub by relay/tickets.ts (gh pr view). Any part may be missing: the title falls back to "PR <number>", the branch and
//           the commit are left out, and the status falls back to open, or to merged / closed from info.merged / the task's own end. A task with no PR or no ticket gives nothing.
//           files (the paths the PR changed) and facts (reviewer, fixVersion, reviewRounds, findingsFixed, tokens) go on the link as given, cleaned, for the Jira fields, components and fix version of relay/jira-facts.ts.
//   once    the link has the PR address as its id, so Jira updates the one link and never makes a second (relay/ticket-stores/jira.ts putLink). The last link sent for each task is also
//           kept in a file (RELAY_JIRA_LINKS_FILE), and the same link twice in a row is not sent again, also after a restart.
//   modes   the sink is the Jira store itself (through its write queue), or while Jira is the mirror { putLink: mirror.link } (relay/ticket-mirror.ts): the same link reaches Jira both ways.
//   safe    text goes through oneLine and the key scrub. observe never throws. A sink that refuses is logged, the link is not marked, and the next event tries again; the queue goes on (2253).
//   producers  reviewsKept() makes the facts of a task's link: reviewer (the name of the session that posted the last counted review), reviewRounds (the task's moves to changes_requested, as relay/coo.ts counts them),
//           findingsFixed (the findings of each counted review that asked for a fix, each head commit once, read with findingsOf of relay/round-gate.ts) and tokens (the spend rows of the ticket, relay/metrics.ts tokensOn).
//           A fact the room does not know is left out, so a restart never writes a zero over a real value. The reviews are kept in memory only.
//           fixVersion comes from releasesOf(git): the newest 20 tags of the repo (v*, a prerelease is not one), each with the pull requests merged since the tag before it, read from the subjects of git log (Merge pull request #N, or (#N) of a squash).
//           reviews.release(repo, version, prs) keeps the tag for each of those PRs of that repo (a prerelease tag is not a release, and the log follows the first parent), and factsOf puts it on the link as fixVersion. The workflow of the tag is not touched: the relay reads the tags itself, and releaseTick(deps) is the hourly read (relay/tickets.ts runs it at start and every hour: no relay event says a tag was cut): it fetches the tags, keeps every release and sends the link again for the merged tasks of the repo when a release or the task list changed, so a restart loses nothing within the 20 tags.
// Tests: relay/test/jira-links.test.ts, relay/test/jira-facts-produced.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import { findingsOf } from './round-gate.ts';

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

const numberOf = (url: any) => { const m = PR.exec(url || ''); return m ? Number(m[1]) : 0; };

async function releasesOf(git: Function, limit = 20) {
  const tags = (await git(['tag', '--list', 'v*', '--sort=-v:refname'])).split('\n').map((t) => t.trim()).filter((t) => /^v\d[\w.]*$/.test(t));
  const out: { version: string; prs: number[] }[] = [];
  for (const [i, tag] of tags.slice(0, limit).entries()) {
    const prs = new Set<number>();
    for (const line of (await git(['log', '--first-parent', '--format=%s', tags[i + 1] ? tags[i + 1] + '..' + tag : tag])).split('\n')) {
      const m = /^Merge pull request #(\d+)/.exec(line) || /\(#(\d+)\)\s*$/.exec(line);
      if (m) prs.add(Number(m[1]));
    }
    out.push({ version: tag.replace(/^v/, ''), prs: [...prs] });
  }
  return out;
}

function releaseTick(deps: { channels: Function; tasksOf: Function; git: Function; merged: Function; reviews: any; link: Function; exists?: Function }) {
  const seen = new Map<string, string>();
  return async () => {
    for (const channel of deps.channels()) {
      const mine = deps.tasksOf(channel).filter((t) => t.ticket && t.pr && t.repo && (!deps.exists || deps.exists(t.repo)));
      for (const repo of new Set<string>(mine.map((t) => t.repo))) {
        await deps.git(repo, ['fetch', '--tags', '--quiet']).catch(() => {});
        const got = await releasesOf((args) => deps.git(repo, args)).catch(() => []);
        if (!got.length) continue;
        for (const r of [...got].reverse()) deps.reviews.release(repo, r.version, r.prs);
        const todo = mine.filter((t) => t.repo === repo && t.state === 'done' && deps.merged(channel, t));
        const key = got.map((r) => r.version + r.prs.join()).join(' ') + todo.map((t) => t.id).join();
        if (seen.get(channel + ' ' + repo) === key) continue;
        for (const t of todo) await deps.link(channel, t);
        seen.set(channel + ' ' + repo, key);
      }
    }
  };
}

function reviewsKept() {
  const released = new Map<string, string>();
  const kept = new Map<string, { reviewer: string; fixed: Map<string, number> }>();
  return {
    note(pr: string, review: { kind?: string; commit?: string; url?: string; body?: string }, reviewer?: string | null) {
      const row = kept.get(pr) || { reviewer: '', fixed: new Map<string, number>() };
      if (reviewer) row.reviewer = reviewer;
      if (review.kind === 'fix') row.fixed.set(String(review.commit || review.url || row.fixed.size), findingsOf(review.body || '').length);
      kept.set(pr, row);
    },
    release(repo: string, version: string, prs: number[]) {
      for (const n of prs) released.set(repo + '#' + n, version);
    },
    factsOf(task: any, tokens?: number) {
      const row = kept.get(task && task.pr), out: Record<string, string | number> = {};
      const version = released.get((task && task.repo) + '#' + numberOf(task && task.pr));
      if (version) out.fixVersion = version;
      const rounds = ((task && task.history) || []).filter((x) => x && x.type === 'moved' && x.to === 'changes_requested').length;
      if (row && row.reviewer) out.reviewer = row.reviewer;
      if (rounds) out.reviewRounds = rounds;
      if (row && row.fixed.size) out.findingsFixed = [...row.fixed.values()].reduce((a, b) => a + b, 0);
      if (tokens) out.tokens = tokens;
      return out;
    }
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

export { create, linkOf, reviewsKept, releasesOf, releaseTick };
