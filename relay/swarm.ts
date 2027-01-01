// The swarm on a red main (part 2 of ticket 2030, ticket 2044). When main stays red 30 minutes after the first task of its fix
// ticket started (relay/swarm-plan.ts due), the relay starts a second and a third Dev on that same ticket. Each is its own task:
// tasks.create makes it a checkout (a git worktree) and a branch of its own from the base, so no two Devs share a folder, and
// its brief says that others work on the same red (task.swarm, relay/tasks.ts). The Devs already running are told the same in a
// typed message. The extra tasks are Autopilot's, so its review and merge rules carry them, and they start outside the limit on
// Tickets at once, since the swarm is part of the fix ticket that already holds its slot. The WIP limit still holds, and a start it
// refuses is tried again on the next pass.
// No Dev starts while a task of the ticket has an open pull request with a merge verdict that waits only on the person's merge
// (autopilot.mergeWaitOf): another Dev would build the same fix again (ticket 2480: PR 2477 waited on a bun.lock merge and the
// swarm started Devs 2 and 3 at 30 minutes, which opened PRs 2478 and 2479).
// The first pull request of the group that merges wins. The relay then closes the open PRs of the other tasks of the ticket (gh pr
// close, with a comment that says why), stops their Devs, and moves those tasks to Done with a note, once, also when main has turned
// green by then (a task with task.swarm keeps its ticket in the pass until it is done). A close that fails is logged and tried again on
// the next pass, and does not hold up the other tasks. No task of the group starts after one merged. A person's merge counts the same as Autopilot's.
// pass(deps) is the whole rule, handed what a real room hands it, so the tests run it with a fake clock and no timer: begin() hands it
// the real tasks, tickets and gh.
import * as plan from './swarm-plan.ts';
import * as tasks from './tasks.ts';
import * as tickets from './tickets.ts';
import * as mainRed from './main-red.ts';
import * as mainCi from './main-ci.ts';
import * as chat from './chat.ts';
import * as config from './config.ts';
import * as gh from './gh.ts';
import * as terminal from './terminal.ts';
import * as delivery from './delivery.ts';
import * as autopilot from './autopilot.ts';

const BY = 'Autopilot';

type Task = any;
type Deps = ReturnType<typeof real>;

const refused = new Map<string, string>();
async function pass(d: Deps) {
  for (const channel of d.channels()) {
    const seen = new Set<string>();
    const reds = new Set(d.fixes(channel));
    for (const id of [...reds, ...d.swarmed(channel)]) {
      if (seen.has(id)) continue;
      seen.add(id);
      const ticket = await d.ticket(channel, id);
      if (!ticket) continue;
      const group = d.group(channel, ticket);
      const flags = group.map((t) => ({ id: t.id, state: t.state, merged: d.merged(channel, t) }));
      const dead = plan.losers(flags);
      if (dead.length) {
        let closed = 0;
        for (const t of group.filter((x) => dead.some((l) => l.id === x.id))) {
          try { await d.close(channel, t, 'Another pull request fixed the red on main and merged.'); closed++; } catch (e) { console.error('Swarm: could not close task ' + t.id + ': ' + e.message); }
        }
        if (closed) d.say(channel, 'A pull request of ' + ticket.id + ' merged, so the relay closed ' + (closed === 1 ? 'one other task, its pull request' : closed + ' other tasks, their pull requests') + ' and its Dev' + (closed === 1 ? '' : 's') + ' stopped.');
        continue;
      }
      if (flags.some((t) => t.merged) || !reds.has(id)) continue;
      if (group.some((t) => t.state !== 'done' && d.waitsOnPerson(channel, t))) continue;
      const first = group.find((t) => !t.swarm);
      if (!first || first.state === 'done') continue;
      const want = plan.due({ now: d.now(), startedAt: Date.parse(first.createdAt), have: group.length });
      if (!want) continue;
      const total = 1 + plan.EXTRA;
      let started = 0;
      for (let i = 0; i < want; i++) {
        const [status, out] = await d.start(channel, ticket, group.length + i + 1, total);
        if (status >= 400) {
          const said = 'The relay could not start Dev ' + (group.length + i + 1) + ' of ' + total + ' on ' + ticket.id + ' yet: ' + out.message;
          if (refused.get(channel + ' ' + ticket.id) !== said) { refused.set(channel + ' ' + ticket.id, said); d.say(channel, said); }
          break;
        }
        started++;
      }
      if (!started) continue;
      d.say(channel, 'Main is still red ' + Math.floor(plan.WAIT_MS / 60000) + ' minutes after ' + ticket.id + ' started, so the relay started ' + started + ' more ' + (started === 1 ? 'Dev' : 'Devs') + ' on it, each in its own checkout. The first pull request that turns green merges.');
      for (const t of group) if (t.state !== 'done') d.tell(channel, t, 'Main is still red and the relay started ' + started + ' more ' + (started === 1 ? 'Dev' : 'Devs') + ' on this same ticket, each in a checkout of its own. The first pull request that turns green merges, and the relay closes the others. Work fast, and keep to the failing test.');
    }
  }
}

const closing = new Set<string>();
const real = (ctx) => ({
  now: Date.now,
  channels: tasks.channels,
  swarmed: (channel) => [...new Set(tasks.list(channel).filter((t) => t.swarm && t.state !== 'done' && t.ticket).map((t) => t.ticket))] as string[],
  fixes: (channel) => mainCi.redOf(channel).map((m) => mainRed.recOf(channel, m.run && m.run.url)).filter((r) => r && r.fix).map((r) => r.fix),
  ticket: async (channel, id) => (await tickets.listAll(channel)).find((t) => t.id === id) || null,
  group: (channel, ticket) => tasks.allOfTicket(channel, ticket),
  merged: (channel, task) => !!task.pr && tasks.prMerged(channel, task),
  start: (channel, ticket, n, of): Promise<[number, any]> => tickets.startSwarm(channel, ticket, n, of, BY, ctx) as Promise<[number, any]>,
  waitsOnPerson: (channel, task) => !!autopilot.mergeWaitOf(channel, task),
  tell: (channel, task, text) => {
    const t = terminal.find(channel, (task as any).owner && (task as any).owner.terminal);
    if (t && !t.exited) delivery.save(channel, { key: 'swarm-told ' + task.id, terminal: t.id, sessionId: t.sessionId, text, expiresAt: Date.now() + 10 * 60000 });
  },
  close: async (channel, task, why) => {
    const key = channel + ' ' + task.id;
    if (closing.has(key)) return;
    closing.add(key);
    try {
      const t = terminal.find(channel, (task as any).owner && (task as any).owner.terminal);
      if (t && !t.exited) terminal.stop(t);
      if (task.pr) await gh.run(['pr', 'close', task.pr, '--comment', why + ' The relay closed this one and stopped its Dev.'], { cwd: (task as any).repo, timeout: 60000 });
      tasks.setState(channel, task, 'done', BY, 'Closed: ' + why);
    } finally { closing.delete(key); }
  },
  say: (channel, text) => chat.announce(channel, text),
});

let running = false;
function begin(ctx) {
  config.every('chatPollSeconds', async () => {
    if (running || gh.paused()) return;
    running = true;
    try { await pass(real(ctx)); } catch (e) { console.error('Swarm: ' + e.message); } finally { running = false; }
  }, 1000);
}

export { pass, begin };
export type { Deps, Task };
