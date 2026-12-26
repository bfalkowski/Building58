// The posting loop of relay/moves-outcome.ts: for each ticket the plan says is due, judge the two weeks, save the
// result, then post the note and the chat line. The result is saved before the note, so a note that throws still
// leaves its outcome and the ticket is not posted again: there is no retry count, a lost note is logged and the
// list on the Metrics page still shows the outcome. One failing ticket does not stop the ones after it. The tickets,
// the numbers and the posts come in as deps, so this file loads only the plan and the state file.
import * as plan from './moves-outcome-plan.ts';
import { postedOf, resultsOf, save } from './moves-outcome-store.ts';

async function tick(channel, now, d) {
  const merged = d.merged(channel, now), posted = postedOf(channel);
  if (!merged.length) return 0;
  const items = plan.due({ tickets: await d.listAll(channel), merged, posted, now });
  let done = 0;
  for (const item of items) {
    try {
      const got = plan.judge(item, d.measures(channel, item.at - plan.DAY), d.measures(channel, now));
      const text = plan.postText(item, got);
      posted[item.ticket] = new Date(now).toISOString();
      resultsOf(channel)[item.ticket] = { name: got.name, unit: got.unit, was: got.was, now: got.now, outcome: got.outcome, at: posted[item.ticket] };
      save();
      await d.note(channel, item.ticket, text);
      d.announce(channel, text, item.ticket);
      done++;
    } catch (e) { console.error('The outcome post for ticket ' + item.ticket + ' failed: ' + e.message); }
  }
  return done;
}

export { tick };
