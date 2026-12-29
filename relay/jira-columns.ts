// The room's states as columns of a Jira board (ticket 2256). Pure: no call to Jira, no file.
//   DEFAULT_MAP            room status -> Jira status for the three default statuses: triage, ready and parked to To Do, started to In Progress,
//                          done and rejected to Done.
//   STATUSES               the room's ticket statuses (the keys of DEFAULT_MAP). STAGES: building, in_review, needs_you. They say where a started
//                          ticket is in the room's flow: a Dev builds it, a reviewer reads its PR, or a task waits on the person.
//   NAMES                  the display name of each of the eight room states a board can show: Triage, Ready, Building, In review, Needs you, Done, Rejected, Parked.
//   resolve(given, names)  names is the list of the project's status names, given the explicit RELAY_JIRA_STATUS_MAP. It answers { base, stage, lacking }.
//                          base[s] is the Jira status of the room status s: the one the map names, else a project status called like the room state
//                          (Triage, Ready, Parked, Done, Rejected, matched without case), else the default. stage[s] is the status of a started
//                          ticket at that stage: the one the map names for it, else a project status called like it (Building, In review, Needs you),
//                          else the status of started. lacking lists the NAMES the project has no status of its own for and the map does not name,
//                          which the room shows with a default status and its label.
//   missing(given, names)  the entries of the map, and the three default statuses, that the project lacks, each as `key to "Status"`. An explicit entry or a default one must exist; an auto-found one always does.
//   lackingLine(lacking)   one line for the start check, or null when nothing lacks.
//   slug(name)             a Jira label part from a session's name: lower case, letters, digits, - and _, at most 40 characters, or '' for none.
//   workerLabel(name)      b58-dev-<slug>, or null.
// Tests: relay/test/jira-board.test.ts, relay/test/jira-start.test.ts.
export const DEFAULT_MAP = { triage: 'To Do', ready: 'To Do', parked: 'To Do', started: 'In Progress', done: 'Done', rejected: 'Done' };
export const STATUSES = Object.keys(DEFAULT_MAP);
export const STAGES = ['building', 'in_review', 'needs_you'];
export const NAMES: Record<string, string> = { triage: 'Triage', ready: 'Ready', building: 'Building', in_review: 'In review', needs_you: 'Needs you', done: 'Done', rejected: 'Rejected', parked: 'Parked' };
export const KEYS = [...STATUSES, ...STAGES];

const same = (a: string, b: string) => String(a).toLowerCase() === String(b).toLowerCase();

export function resolve(given: Record<string, string> | null | undefined, names: string[]) {
  const g = given || {};
  const found = (what: string) => names.find((n) => same(n, what));
  const base: Record<string, string> = {};
  for (const s of STATUSES) base[s] = g[s] || (s === 'started' ? undefined : found(NAMES[s])) || DEFAULT_MAP[s];
  const stage: Record<string, string> = {};
  for (const s of STAGES) stage[s] = g[s] || found(NAMES[s]) || base.started;
  const lacking = Object.keys(NAMES).filter((s) => !g[s] && !found(NAMES[s]));
  return { base, stage, lacking };
}

export function missing(given: Record<string, string> | null | undefined, names: string[]) {
  const got = resolve(given, names), all: Record<string, string> = Object.assign({}, got.base, got.stage);
  return KEYS.filter((k) => (STATUSES.includes(k) || (given && given[k])) && !names.some((n) => same(n, all[k]))).map((k) => k + ' to "' + all[k] + '"');
}

export function lackingLine(lacking: string[]) {
  if (!lacking.length) return null;
  return 'The project has no status for ' + lacking.map((s) => NAMES[s]).join(', ') + '. The room shows them with To Do, In Progress or Done and a label, and works the same.';
}

export function slug(name: unknown) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}
export function workerLabel(name: unknown) {
  const s = slug(name);
  return s ? 'b58-dev-' + s : null;
}
