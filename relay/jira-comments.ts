// The room's comments on a Jira ticket (ticket 2197, part 2). With RELAY_TICKET_STORE=jira, each change of state of the task of a ticket adds one short
// comment to the Jira ticket: the state and, once there is one, the PR link. relay/tickets.ts calls observe from the task events.
//   observe(channel, task, kind, merged?)   kind is 'created' (Started), 'pr' (PR opened) or 'state'. A state gives a comment for in_review (In review), changes_requested
//                                           (the review asked for changes), waiting_on_you (handed to the person) and done (Merged when merged is true, else Done).
//                                           building and queued give none. A state that is the same as the last one commented on that ticket gives no second comment,
//                                           and the last state is kept in a file (RELAY_JIRA_COMMENTS_FILE), so a restart does not repeat it.
//                                           A PR link is its own state: a new link is a new comment.
//   The comment goes through store.addNote, which is the queue of relay/jira-outbox.ts: while Jira is down the comment is kept there and sent later, and the task is
//   never held, since observe never throws and nobody awaits it. A comment the store refuses (it throws) is logged, and the state is not marked, so the next change tries again.
//   options.who(channel, task) names the session that has the task (relay/jira-board.ts); a comment other than Merged and Done ends with ` By: NAME.` when there is one. Only the name, never a session's words.
//   Text goes through oneLine. A task with no ticket gives nothing.
//   The store is any object with addNote. With the Jira store it is the store itself; while Jira is the mirror it is { addNote: mirror.comment }, so the same comments
//   reach Jira through the queue of relay/ticket-mirror.ts, in order with the notes (ticket 2257, part 1).
// Tests: relay/test/jira-comments.test.ts, relay/test/jira-mirror-comments.test.ts.
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';

const WORDS: Record<string, string> = {
  started: 'Started: the room began work on this ticket.',
  in_review: 'In review.',
  changes_requested: 'The review asked for changes.',
  waiting_on_you: 'Handed to the person: the room waits on them.',
  merged: 'Merged.',
  done: 'Done.'
};

function line(key: string, pr: string | null, who?: string | null) {
  const text = key.startsWith('pr ') ? 'PR opened.' : WORDS[key];
  return oneLine(text + (pr ? ' PR: ' + pr : '') + (who && key !== 'merged' && key !== 'done' ? ' By: ' + who + '.' : ''), 400);
}

function create(options: { store: any; file?: string; log?: Function; who?: Function }) {
  const file = options.file || state.file('jira-comments.json', 'RELAY_JIRA_COMMENTS_FILE');
  const log = options.log || ((text: string) => console.error(text));
  const owns = claim(file);
  const last = new Map<string, string>(Object.entries(owns ? files.load(file, {}, files.isRecord) as Record<string, string> : {}).filter(([, v]) => typeof v === 'string'));
  const save = () => {
    if (!owns) return;
    try { files.save(file, Object.fromEntries(last)); } catch (e) { log('Could not save the Jira comments file ' + file + ': ' + e.message); }
  };
  const keyOf = (kind: string, task: any, merged: boolean) => {
    if (kind === 'created') return 'started';
    if (kind === 'pr') return task.pr ? 'pr ' + task.pr : null;
    if (task.state === 'done') return merged ? 'merged' : 'done';
    return ['in_review', 'changes_requested', 'waiting_on_you'].includes(task.state) ? task.state : null;
  };
  async function observe(channel: string, task: any, kind: string, merged = false) {
    if (!task || !task.ticket) return;
    const key = keyOf(kind, task, merged);
    const slot = channel + '/' + task.ticket + ' ' + (task.ticketAt || '');
    if (!key || last.get(slot) === key) return;
    const before = last.get(slot);
    last.set(slot, key);
    try {
      await options.store.addNote(channel, task.ticket, { by: 'the relay', text: line(key, task.pr || null, options.who ? options.who(channel, task) : null) });
      save();
    } catch (e) {
      if (before === undefined) last.delete(slot); else last.set(slot, before);
      log('Could not comment on ' + task.ticket + ' in Jira: ' + oneLine(e && e.message, 200));
    }
  }
  return { observe };
}

export { create, line };
