#!/usr/bin/env bun
// The relay. Passes commands from outside callers (curl, a script,
// an agent) to a page running the world, and passes results and events back.
// Bun 1.4 or later (docs/constitution.md article 9). Started on Node, it says so and stops.
// This file only chooses: the supervisor, or the relay itself (relay/worker.ts), which it loads only in the
// worker, so the supervisor process never loads the relay's modules. The worker first chooses the store (relay/store-start.ts), before any module loads, then, with RELAY_TICKET_STORE=jira, runs the Jira start check (relay/jira-start.ts) and stops with its one line, unless Jira did not answer.
if (!process.versions.bun) {
  console.error('Building58 runs on Bun. Install Bun 1.4 or later (https://bun.sh), then start the room with bun run office, or with bun relay/server.ts.'); process.exitCode = 1;
} else if (process.env.RELAY_WORKER !== '1') {
  (await import('./supervisor.ts')).supervise(import.meta.filename);
} else {
  const { start } = await import('./store-start.ts');
  try { await start(process.env, (await import('./state.ts')).dir()); } catch (e) { console.error(e.message); process.exit(1); }
  const jiraStart = await import('./jira-start.ts');
  if (jiraStart.isJira(process.env.RELAY_TICKET_STORE)) {
    const checked = await jiraStart.check(process.env);
    if ('error' in checked) {
      console.error('Jira ticket store: ' + checked.error + (checked.down ? ' The room starts anyway and keeps writes until Jira answers.' : ''));
      if (!checked.down) process.exit(1);
    } else {
      if ('note' in checked) console.log('Jira ticket store: ' + checked.note);
      if ('board' in checked && checked.board) Object.assign(process.env, { RELAY_JIRA_BOARD: String(checked.board.id), RELAY_JIRA_BOARD_SPRINTS: checked.board.sprints ? '1' : '' });
    }
  }
  await import('./worker.ts');
}
