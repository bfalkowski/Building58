// A swarm on a red main, as plain functions of what the relay already keeps, so the tests run them on made-up data and a fake
// clock. relay/swarm.ts gathers the state and carries the actions out. Part 2 of ticket 2030 (ticket 2044).
//
//   due({ now, startedAt, have })   how many more Devs start on the red's fix ticket: none until the fix ticket's first task is
//                                    WAIT_MS (30 minutes) old, then as many as bring the Devs on it up to 1 + EXTRA (3)
//   losers(group)   the tasks of the fix ticket to close once one of them merged: each other task that is not done, or none
//                    while no task merged. A task is { id, state, merged }.
//   line(n, total)   the sentence in the brief of Dev n of total: others work on the same red, each in a checkout of its own
//
// The extra Devs start outside the limit on Tickets at once (Autopilot's own limit): the fix ticket already holds its slot and the
// swarm is part of it. The WIP limit still holds, so a full floor starts fewer.
const WAIT_MS = 30 * 60000;
const EXTRA = 2;

function due({ now, startedAt, have }: { now: number; startedAt: number; have: number }) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now) || now - startedAt < WAIT_MS) return 0;
  return Math.max(0, 1 + EXTRA - have);
}

function losers(group: { id: string; state: string; merged: boolean }[]) {
  if (!group.some((t) => t.merged)) return [];
  return group.filter((t) => !t.merged && t.state !== 'done');
}

const line = (n: number, total: number) => ' Main is red and ' + (total - 1) + ' other ' + (total - 1 === 1 ? 'Dev works' : 'Devs work') + ' on this same ticket, each in a checkout of its own, and you are Dev ' + n + ' of ' + total + '. The first pull request that turns green merges. The relay then closes the others and stops their Devs, so work fast, keep to the failing test, and do not touch another checkout.';

export { due, losers, line, WAIT_MS, EXTRA };
