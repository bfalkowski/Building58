// The look of the monitor (relay/monitor.ts): once the switch is on, for each listed repo, read the open issues,
// plan which to file (relay/monitor-plan.ts), file each as one Triage ticket and keep its id. Every deps call comes in
// as d, so this file loads only the plan and the store. The first look at a repo stores its time and files nothing,
// so no backlog is poured in. A repo whose issues or merged pull requests cannot be read is left for the next look
// (logged), and the other repos go on. A filing that fails or takes over 15 seconds is tried again on the next look:
// no id is stored, and the Monitor line of a ticket that was made after all keeps the issue from being filed twice.
// The day's limit is counted from the tickets' own filing times across all repos, so it holds across a restart.
// Before the look the kept share is read (keptShare): once the least number of 14 day old tickets is reached and the
// share kept is under the floor, d.turnOff() turns the switch off, the stop and its words are stored for Needs you
// (relay/monitor.ts needsOf), and nothing is read or filed. Tickets filed before a stop are not counted again.
// Every look counts: looks, issues seen and tickets filed are kept for each repo, so nothing found is a number.
import * as plan from './monitor-plan.ts';
import { repoOf, stoppedOf, stop, save } from './monitor-store.ts';

const FILE_TIMEOUT_MS = 15000;

async function withTimeout(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in ' + ms + ' ms')), ms); timer.unref(); })]); } finally { clearTimeout(timer); }
}

async function lookAt(channel, repo, now, all, filedToday, d) {
  const st = repoOf(channel, repo);
  if (!st.firstLook) {
    st.firstLook = new Date(now).toISOString();
    st.looks++;
    save();
    return 0;
  }
  const issues = await d.issues(repo);
  const nums = [...new Set(issues.flatMap((i) => plan.prsNamed(repo, String(i.title || '') + '\n' + String(i.body || ''))))];
  const merged = nums.length ? await d.merged(repo, nums) : {};
  const got = plan.look({ repo, issues, tickets: all, firstLook: Date.parse(st.firstLook), filedToday: filedToday(), merged });
  st.looks++;
  st.seen += got.counts.seen;
  st.waiting = got.counts.wait;
  let made = 0;
  for (const one of got.file) {
    try {
      const id = await withTimeout(Promise.resolve(d.file(channel, { title: one.title, text: one.text })), d.fileTimeoutMs || FILE_TIMEOUT_MS);
      st.issues[one.issue] = id;
      st.filed++;
      made++;
      filedToday.add();
    } catch (e) { console.error('The Triage ticket for issue ' + one.issue + ' of ' + repo + ' was not filed, it is tried again on the next look: ' + e.message); }
  }
  save();
  return made;
}

async function tick(channel, now, d) {
  const s = d.settings();
  if (!s.on || !s.repos.length) return 0;
  const all = await d.listAll(channel);
  const stopped = stoppedOf(channel);
  const share = plan.keptShare(all, now, stopped ? Date.parse(stopped.at) : 0, s);
  if (share.missed) {
    stop(channel, new Date(now).toISOString(), plan.stopLine(share, s.floor));
    save();
    d.turnOff();
    return 0;
  }
  let today = plan.filedSince(all, now - plan.DAY);
  const filedToday = Object.assign(() => today, { add: () => { today++; } });
  let done = 0;
  for (const repo of s.repos) {
    try { done += await lookAt(channel, repo, now, all, filedToday, d); } catch (e) { console.error('The monitor could not look at ' + repo + ', it tries again on the next look: ' + e.message); }
  }
  return done;
}

export { tick, FILE_TIMEOUT_MS };
