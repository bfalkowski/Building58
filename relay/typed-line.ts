// Which typed line goes on a ticket's history (relay/hooks.ts typedLine, registered in relay/tickets.ts). A line the person
// typed to a session, or posted on the chat board to mention one, is kept only when the session is a Dev with a task that has
// a ticket, and the line is not a key. A reviewer, a session with no task, and a task with no ticket keep nothing.
export function keepTyped({ t, task, text, safe, add }): boolean {
  if (!t || !t.task || t.reviewOf || !task || !task.ticket || !safe(text)) return false;
  add({ id: task.ticket, createdAt: task.ticketAt }, text);
  return true;
}
