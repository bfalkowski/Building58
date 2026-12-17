// An open PR that needs its Dev (review news, a failed check, a merge of main) and has none running
// (task.needsDev, set by Autopilot's bring-back) counts toward the build limit until its Dev is back or
// the PR merges. load takes the tasks the build count has not counted. A PR that waits only on a review adds nothing. first names the Dev owed longest: a freed
// desk goes to it before a new ticket starts. deskStep frees one desk for it, once: while it is away the next
// look frees no more, so a Dev that cannot come back does not cost a session on each tick.
// Bun runs it as it is, with no build step, and the CommonJS files that require it get its types.

type Waiting = { state?: string; pr?: string | null; needsDev?: { at: number; for?: string; freed?: boolean } | null; [key: string]: any };

const waiting = <T extends Waiting>(list: T[]): T[] => list.filter((t) => t.pr && t.needsDev && !['done', 'waiting_on_you'].includes(t.state)).sort((a, b) => a.needsDev.at - b.needsDev.at);
const load = (building: number, uncounted: Waiting[]): number => building + waiting(uncounted).length;
const first = <T extends Waiting>(list: T[]): T | null => waiting(list)[0] || null;

const deskStep = <T extends Waiting>(list: T[]): { owed: T | null; free: boolean } => {
  const owed = first(list);
  return { owed, free: !owed || !owed.needsDev.freed };
};

export { waiting, load, first, deskStep };
