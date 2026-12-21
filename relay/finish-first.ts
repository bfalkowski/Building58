// An open PR that needs its Dev (review news, a failed check, a merge of main) and has none running
// (task.needsDev, set by Autopilot's bring-back) counts toward the build limit until its Dev is back or
// the PR merges. load takes the tasks the build count has not counted. A PR that waits only on a review adds nothing. first names the Dev owed longest: a freed
// desk goes to it before a new ticket starts. atFullFloor frees one desk for it, once: while it is away the next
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

type FullFloor = { idle: string | null; why: string | null };
const atFullFloor = async <T extends Waiting>(list: T[], nextId: string, freeADesk: () => Promise<string | null>, save: () => void): Promise<FullFloor> => {
  const { owed, free } = deskStep(list);
  const named = owed ? owed.ticket || 'task ' + owed.id : '';
  if (!free) return { idle: 'Waiting for the Dev of ' + named + ' to come back before ' + nextId + ' starts.', why: null };
  const why = await freeADesk();
  if (!why && owed) {
    owed.needsDev.freed = true;
    save();
    return { idle: 'Freed a desk for the Dev of ' + named + ': it comes back before ' + nextId + ' starts.', why: null };
  }
  return { idle: null, why };
};

export { waiting, load, first, deskStep, atFullFloor };
