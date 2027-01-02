// The Needs you push rows (ticket 1941, Ladder 3 of epic 1931, part 6): which items on Needs you the relay pushes to the person's
// phone when they are left alone, as rows of the rule table. They replace the pushed() test that relay/needs-alert-plan.ts kept,
// deleted in the pull request that added this file. A new case is a new row, never a new watcher. No row is off by default: the one
// switch is the wait in Settings (needsAlertMinutes), and 0 there sends nothing, as before.
// A row: { id, jam, owner, step, wait, pushes, pr, check }.
//   id      the row's name, and the row field of each push the plan sends.
//   jam     the jam kind the case belongs to, a key of JAM_KINDS (relay/metrics-plan.ts), so the jam log and Metrics count it as before.
//           The push itself logs no jam today.
//   owner   'person': the push is the last step of the ladder (step 4); there is no next step.
//   wait    'needsAlertMinutes': the item must stay on the list, undismissed and with no lease held, for that wait before each push.
//   wait    'now' (autopilot-off): the push is due at once, whatever the wait in Settings, since the whole room stops starting and merging.
//   pushes  how many pushes the row sends, 2 (1 for main-fix-merge: a red main whose fix PR waits only on the person's merge, ticket 2480, whose line names the PR), and then never again while the item stays.
//   pr      'none': a push about an item never needs a PR to exist.
//   check   (item) => true when the row pushes this item. item { id, kind, severity, task }.
// rowOf(item) returns the first row that hits the item, or null: the item is not pushed. Plain functions with no side effects, so
// relay/test/needs-alert-rules.test.ts can give each row a made-up item.
const MAX_PUSHES = 2;

const ROWS = [
  { id: 'autopilot-off', jam: 'other', owner: 'person', step: 4, wait: 'now', pushes: 1, pr: 'none',
    check: (i) => i.kind === 'autopilot-off' },
  { id: 'main-fix-merge', jam: 'main-red', owner: 'person', step: 4, wait: 'needsAlertMinutes', pushes: 1, pr: 'none',
    check: (i) => i.severity === 'high' && i.kind === 'main-fix' && !!i.pr },
  { id: 'main-red', jam: 'main-red', owner: 'person', step: 4, wait: 'needsAlertMinutes', pushes: MAX_PUSHES, pr: 'none',
    check: (i) => i.severity === 'high' && (i.kind === 'main' || i.kind === 'main-fix') },
  { id: 'high', jam: 'other', owner: 'person', step: 4, wait: 'needsAlertMinutes', pushes: MAX_PUSHES, pr: 'none',
    check: (i) => i.severity === 'high' },
  { id: 'dev-asks', jam: 'dev-asks', owner: 'person', step: 4, wait: 'needsAlertMinutes', pushes: MAX_PUSHES, pr: 'none',
    check: (i) => i.kind === 'question' && !!i.task },
  { id: 'proposal-late', jam: 'other', owner: 'person', step: 4, wait: 'needsAlertMinutes', pushes: MAX_PUSHES, pr: 'none',
    check: (i) => i.kind === 'proposal-late' }
];

const rowOf = (item) => (item ? ROWS.find((r) => r.check(item)) || null : null);
const jamOf = (id) => (ROWS.find((r) => r.id === id) || { jam: 'other' }).jam;

export { ROWS, rowOf, jamOf, MAX_PUSHES };
