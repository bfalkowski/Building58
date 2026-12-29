// The posting loop of relay/moves-outcome.ts: for each ticket the plan says is due, judge the two weeks, save the
// result, then post the note and the chat line. The result is saved before the note, so a note that throws still
// leaves its outcome and the ticket is not posted again: there is no retry count, a lost note is logged and the
// list on the Metrics page still shows the outcome. One failing ticket does not stop the ones after it. The tickets,
// the numbers and the posts come in as deps, so this file loads only the plan and the state file.
// A "no change" outcome is then filed as one Triage ticket (d.file, plan.filing words it): the result keeps filed: null
// until it is filed, then the new ticket's id, so each merged ticket files once and a filing that failed or timed out
// (15 seconds) is tried again on the next read. The filing comes after the post, so it never holds the post.
import * as plan from './moves-outcome-plan.ts';
import { postedOf, resultsOf, save } from './moves-outcome-store.ts';

const FILE_TIMEOUT_MS = 15000;

async function withTimeout(promise, ms) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer in ' + ms + ' ms')), ms); timer.unref(); })]); } finally { clearTimeout(timer); }
}

async function fileOne(channel, id, tickets, d) {
  const r = resultsOf(channel)[id];
  try {
    const t = tickets.find((x) => x.id === id);
    const made = await withTimeout(Promise.resolve(d.file(channel, plan.filing({ ticket: id, title: t && t.title }, r, t))), d.fileTimeoutMs || FILE_TIMEOUT_MS);
    r.filed = made;
    save();
  } catch (e) { console.error('The Triage ticket for the outcome of ticket ' + id + ' was not filed, it is tried again on the next read: ' + e.message); }
}

async function tick(channel, now, d) {
  const merged = d.merged(channel, now), posted = postedOf(channel);
  const results = resultsOf(channel);
  const retry = Object.keys(results).filter((id) => results[id].outcome === 'no change' && results[id].filed === null);
  if (!merged.length && !retry.length) return 0;
  const all = await d.listAll(channel);
  const items = plan.due({ tickets: all, merged, posted, now });
  let done = 0;
  for (const item of items) {
    try {
      const got = plan.judge(item, d.measures(channel, item.at - plan.DAY), d.measures(channel, now));
      const text = plan.postText(item, got);
      posted[item.ticket] = new Date(now).toISOString();
      results[item.ticket] = Object.assign({ name: got.name, unit: got.unit, was: got.was, now: got.now, outcome: got.outcome, at: posted[item.ticket] }, got.outcome === 'no change' ? { filed: null } : {});
      save();
      await d.note(channel, item.ticket, text);
      d.announce(channel, text, item.ticket);
      done++;
    } catch (e) { console.error('The outcome post for ticket ' + item.ticket + ' failed: ' + e.message); }
  }
  for (const id of Object.keys(results).filter((x) => results[x].outcome === 'no change' && results[x].filed === null)) await fileOne(channel, id, all, d);
  return done;
}

export { tick };
