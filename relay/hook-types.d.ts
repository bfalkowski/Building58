// The callback types of relay/hooks.ts. They live in a .d.ts file because ESLint's no-unused-vars reads the
// parameter names of a function type as unused variables, and .d.ts files are outside that rule.
type Fn = (...args: any[]) => any;
type List<F extends Fn> = ((fn: F) => void) & { fns: F[] };
type Slot<F> = ((fn: F) => void) & { fn: F };

type Session = any;
type Task = any;
type Work = Record<string, any> | null;

type HookSeen = (channel: string, t: Session, ev: Record<string, any>) => void;
type OnSession = (channel: string, t: Session) => void;
type OnSessionCgroup = (channel: string, id: string, event: { kind: 'oom' | 'none', memoryMb?: number | null, why?: string }) => void;
type OnSessionEnd = (channel: string, t: Session, code: number | null, closing: boolean) => void;
type OnSessionMoved = (channel: string, t: Session, from: string) => void;
type RefreshHold = (t: Session) => boolean;
type OnTypedLine = (channel: string, t: Session, text: string, at: string) => void;
type OnPromptAnswered = (channel: string, t: Session, known: any) => void;
type OnReviewDone = (channel: string, t: Session) => unknown;
type WorkOf = (channel: string, t: Session) => Work;
type WorkAdd = (channel: string, t: Session, work: Work) => Work;
type UpdateHold = { updating: () => boolean; restarting: () => boolean; holding: () => boolean };
type OnPause = (p: any, fresh: boolean) => void;
type OnResume = (p: any, heldMs: number, by?: string) => void;
type OnTask = (channel: string, task: Task) => void;
type TaskClean = (channel: string, task: Task) => unknown;
type OnRoomMerged = (channel: string, task: Task, by: string) => void;
type OnTicketFiled = (channel: string, ticket: any, agent: any, at: number) => void;
type FindTicket = (channel: string, id: string) => Promise<any>;
type OnReviewSeen = (channel: string, pr: string, commit: string, comment?: string) => void;
type KeyTest = (key: string) => boolean;
type Dropper = (test: KeyTest) => void;

export type { HookSeen, Fn, List, Slot, OnSession, OnTypedLine, OnSessionCgroup, OnSessionEnd, OnSessionMoved, RefreshHold, OnPromptAnswered, OnReviewDone, WorkOf, WorkAdd, UpdateHold, OnPause, OnResume, OnTask, TaskClean, OnTicketFiled, OnRoomMerged, FindTicket, OnReviewSeen, KeyTest, Dropper };
