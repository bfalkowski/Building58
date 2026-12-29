// Who works on a ticket and where it is in the room's flow, for the Jira board (ticket 2256). Pure: it reads a task and the sessions' list, calls nothing.
//   stageOf(task)           the stage of a task that is not done: in_review while a review runs on it, needs_you when the task waits on the person, else building. null for a done task.
//   workerOf(task, terms)   the name of the session that has the task now, or null. While the task is in review it is the reviewer's, when one runs on the task's PR
//                           (a session with reviewOf or role reviewer and the same pr, not exited), else the Dev's (the terminal named by task.owner.terminal). Only the name: never a word the session said.
//   changeOf(task, terms)   the fields the room writes to the ticket: { stage, worker }, or { stage: null, worker: null } for a done task.
// relay/tickets.ts writes them with each change of the task's state and when a session is named. relay/ticket-stores/jira.ts turns them into the status, the label b58-dev-NAME and the Agent field; relay/jira-comments.ts puts the name in the comment.
// Tests: relay/test/jira-board.test.ts.
import { oneLine } from './clean.ts';

type Term = { id?: string; who?: string | null; role?: string; reviewOf?: string; pr?: string; exited?: boolean };
type Task = { state?: string; pr?: string | null; owner?: { terminal?: string } | null };

const REVIEWING = ['in_review'];

export function stageOf(task: Task) {
  if (!task || task.state === 'done') return null;
  if (REVIEWING.includes(task.state as string)) return 'in_review';
  return task.state === 'waiting_on_you' ? 'needs_you' : 'building';
}

export function workerOf(task: Task, terms: Term[]) {
  if (!task || task.state === 'done') return null;
  const alive = (terms || []).filter((t) => t && !t.exited && t.who);
  const reviewer = task.state === 'in_review' && task.pr ? alive.find((t) => (t.role === 'reviewer' || t.reviewOf) && (t.reviewOf || t.pr) === task.pr) : null;
  const dev = task.owner && task.owner.terminal ? alive.find((t) => t.id === task.owner!.terminal) : null;
  const named = reviewer || dev;
  return named ? oneLine(named.who, 60) || null : null;
}

export function changeOf(task: Task, terms: Term[]) {
  return { stage: stageOf(task), worker: workerOf(task, terms) };
}
