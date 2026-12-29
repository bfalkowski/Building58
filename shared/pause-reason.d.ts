declare var PauseReason: {
  of(p: { why: string; since: number; until?: number | null; reason?: string | null }, when: (ms: number, since: number) => string): string;
};
