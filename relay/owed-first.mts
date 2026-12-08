// A Dev owed fixes (task.bringBack) comes back before a review of new work takes the free desk.
// oldest names the Dev owed longest. canStart names the one that can start once a desk is free: not one
// the WIP limit holds, since a review of new work may be what frees that slot.
// The owed task's own follow-up review is not new work, so it never waits here.
// Node strips the types, so it runs with no build step, and the CommonJS files that require it get its types.

type BringBack = { at: number; error?: string; why?: string };
type Owed = { state?: string; bringBack?: BringBack | null; [key: string]: any };

const owedTasks = <T extends Owed>(list: T[]): T[] => list.filter((t) => t.bringBack && t.state !== 'done').sort((a, b) => a.bringBack.at - b.bringBack.at);
const oldest = <T extends Owed>(list: T[]): T | null => owedTasks(list)[0] || null;
const canStart = <T extends Owed>(list: T[]): T | null => owedTasks(list).find((t) => t.bringBack.error !== 'wip_limit') || null;

export { owedTasks, oldest, canStart };
