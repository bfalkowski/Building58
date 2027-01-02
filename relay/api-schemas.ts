// The shapes of the relay's core resources and requests, as JSON Schema: tickets, tasks, sessions, the
// Floor, commands, events and a reviewer's verdict. relay/server.ts checks the JSON types of a request
// to a route in REQUESTS before the route reads it, and answers 400 with bad_type when one is wrong. Each
// route still checks the values itself, with its own error codes. relay/openapi.ts puts these schemas in
// docs/openapi.json, and relay/test/openapi.test.ts checks real answers against RESPONSES and that each
// route refuses a request that breaks its schema. Each request schema has an example, which the test
// checks against the schema. Keys are a method and a path under /channels/{channel}.

import * as metricsPlanModule from './metrics-plan.ts';
import * as workerAlivePlanModule from './worker-alive-plan.ts';
const S = (extra?) => Object.assign({ type: 'string' }, extra);
const N = (extra?) => Object.assign({ type: 'number' }, extra);
const B = { type: 'boolean' };
const orNull = (schema) => Object.assign({}, schema, { type: [].concat(schema.type, 'null') });
const list = (items) => ({ type: 'array', items });
const obj = (properties, required?, extra?) => Object.assign({ type: 'object', properties, required: required || [], additionalProperties: true }, extra);
const ref = (name) => ({ $ref: '#/components/schemas/' + name });
const okWith = (properties, required?) => obj(Object.assign({ ok: { const: true } }, properties), ['ok'].concat(required || []));

const PRIORITIES = ['high', 'normal', 'low'];
const STATUSES = ['triage', 'ready', 'parked', 'started', 'done', 'rejected'];
const STATES = ['building', 'in_review', 'queued', 'changes_requested', 'waiting_on_you', 'done'];
const WORD = '^[a-z][a-z0-9-]{0,23}$';

const SPEND_ROLE_NAMES = ['lead', 'dev', 'reviewer', 'pm', 'manager', 'coo', 'security', 'ask'];
const SPEND_COST = obj({ usd: N(), guess: B, unpriced: N() }, ['usd', 'guess', 'unpriced']);
const SPEND_KINDS = { tokens: N(), input: N(), cacheWrite: N(), cacheRead: N(), output: N() };
const SPEND_ROLE = obj({ sessions: N(), turns: N(), cost: SPEND_COST, costMerged: SPEND_COST, usdPerMerged: orNull(N()), ...SPEND_KINDS }, ['sessions', 'turns', 'cost', 'costMerged', 'usdPerMerged', 'tokens']);
const SPEND_DAY = obj({ day: S(), roles: obj(Object.fromEntries(SPEND_ROLE_NAMES.map((r) => [r, obj(SPEND_KINDS)]))), cost: SPEND_COST, costByRole: obj(Object.fromEntries(SPEND_ROLE_NAMES.map((r) => [r, SPEND_COST]))), usdPerMerged: orNull(N()), merged: N(), tokensPerMerged: orNull(N()), ...SPEND_KINDS }, ['day', 'roles', 'cost', 'costByRole', 'merged', 'tokens']);
const SCHEMAS = {
  Ok: okWith({}),
  Problem: obj({ ok: { const: false }, error: S({ description: 'A short code, such as bad_param, forbidden or not_found.' }), message: S({ description: 'What went wrong, in plain words.' }) }, ['ok', 'error', 'message']),
  TicketStep: obj({ at: S(), stage: S(), by: S() }, ['at', 'stage', 'by'], { description: 'One step in a ticket\'s history.' }),
  TicketNote: obj({ by: S({ description: 'Who wrote it, as the relay named them.' }), role: orNull(S({ description: 'dev, reviewer, pm, lead, manager or null for the person.' })), at: S(), text: S({ maxLength: 2000 }) }, ['by', 'at', 'text'], { description: 'A note a session added to a ticket. It is not part of the ticket\'s body.' }),
  Ticket: obj({
    id: S({ description: 'Such as T-5, or the issue number in the GitHub store.' }),
    title: S({ maxLength: 80 }),
    body: S({ maxLength: 8000 }),
    status: S({ enum: STATUSES }),
    priority: S({ enum: PRIORITIES }),
    rank: N({ description: 'Its place in the work order within its priority.' }),
    repo: orNull(S()),
    base: orNull(S({ description: 'The branch a start makes its branch from.' })),
    kind: orNull(S({ pattern: WORD })),
    labels: list(S({ pattern: WORD })),
    alert: { type: 'object', description: 'Only on an old ticket the manager\'s watch filed before alerts moved to Needs you: the problem it is about. The watch closes such a ticket once.' },
    blockedBy: list(S()),
    waitingFor: list(S()),
    rejectedBlockers: list(S()),
    codeOnMain: B,
    needsDetail: B,
    approved: B,
    approvedBy: orNull(S()),
    approvedVia: orNull(S({ description: 'PM when the PM approved it, under The PM may approve, auto when Autopilot approved it under Approve Triage tickets by itself, or assignee when a person assigned the Jira ticket to the room user. The Board says approved by the PM, by itself or by assignment.' })),
    parkedReason: orNull(S({ description: 'Only in Parked: why the ticket waits.' })),
    wake: orNull(obj({ kind: S({ enum: ['date', 'pr', 'run', 'ticket'] }), target: S() }, ['kind', 'target'])),
    wakeState: orNull(S({ enum: ['met', 'not-met', 'unknown', null], description: 'Only in Parked with a wake condition: met, not met, or unknown when the relay cannot find the PR, run or ticket it names. Unknown is never met.' })),
    createdBy: orNull(S()),
    heldBack: orNull(S({ description: 'Why nothing starts it by itself: a hold, a design ticket, a proposal, a low-priority approval over 14 days old, or no repo on a Triage or Ready ticket.' })),
    mark: orNull(S({ enum: ['hold'] })),
    holdReason: orNull(S({ description: 'Why it is on hold, one line.' })),
    holdUntil: orNull(S({ description: 'The day, YYYY-MM-DD, the hold is looked at again: Needs you gets one item then.' })),
    container: { type: ['boolean', 'null'], description: 'True for an epic that holds other tickets: it is never work and nothing starts it.' },
    parent: orNull(S({ description: 'The id of the container ticket or the Jira epic key (KEY-N) the ticket belongs to.' })),
    noParentWhy: orNull(S({ description: 'One line: why the ticket has no parent.' })),
    likely: list(obj({ id: S(), title: S(), status: S({ enum: STATUSES }) }, ['id', 'title', 'status'], { description: 'An open ticket that looks like the same work. Only a ticket filed on GitHub carries it.' })),
    task: { type: ['object', 'null'], description: 'Its task once started.' },
    history: list(ref('TicketStep')),
    notes: list(ref('TicketNote')),
    builtFrom: orNull(obj({ at: S({ description: 'When the Dev was briefed with this text, or sent the change.' }), changed: list(S({ enum: ['title', 'body'] })) }, ['at', 'changed'], { description: 'A started ticket in the GitHub store: the time of the text the Dev builds from, and which of title and body the issue has changed since. Empty changed means the text is the same.' })),
    issueUrl: S({ description: 'The ticket\'s page in its store, an https link. A store that has pages sets it, such as the GitHub store.' }),
    createdAt: S(),
    updatedAt: S()
  }, ['id', 'title', 'status', 'priority', 'createdAt', 'updatedAt']),
  TicketList: okWith({ store: S(), wipLimit: N(), leadStarts: N(), leadStartsLeft: N(), statuses: list(S({ enum: STATUSES })), kinds: list(S()), labels: list(S()), tickets: list(ref('Ticket')) }, ['tickets', 'statuses', 'kinds', 'labels']),
  TicketOne: okWith({ ticket: ref('Ticket'), warning: S({ description: 'Set when a session files a ticket from a repo that is not the relay\'s own and has no ticket in this room: the repo the ticket names.' }) }, ['ticket']),
  NewTicket: obj({
    title: S({ minLength: 1, maxLength: 80 }),
    body: S({ maxLength: 8000 }),
    priority: S({ enum: PRIORITIES }),
    repo: S({ description: 'The folder of the repo. A session files in its own folder, and this is ignored.' }),
    kind: orNull(S({ pattern: WORD })),
    labels: { type: ['array', 'string'], items: S({ pattern: WORD }), description: 'A list, or one string with commas between.' },
    blockedBy: list(S()),
    shapes: list({ type: ['string', 'number'] }),
    parent: S({ maxLength: 64, description: 'The person or the standing PM: a container ticket of the room or a Jira epic key KEY-N.' }),
    noParentWhy: S({ maxLength: 200, description: 'The person or the standing PM: one line, why the ticket has no parent.' })
  }, ['title'], { examples: [{ title: 'Flaky test in tasks.test.ts', body: 'It fails about one run in ten on CI.', priority: 'normal', kind: 'bug', labels: ['flaky'] }] }),
  TicketMove: obj({
    to: S({ enum: STATUSES }),
    reason: S({ description: 'The person only. With "to": "parked": why the ticket waits, cut to 300 characters. Required.' }),
    wake: obj({ kind: S({ enum: ['date', 'pr', 'run', 'ticket'] }), target: S({ description: 'A day (YYYY-MM-DD), a PR link, a workflow run link or number, or a ticket id.' }) }, ['kind', 'target'], { description: 'The person only. With "to": "parked": the condition that puts the ticket on Needs you, once. It never moves the ticket. A target the relay cannot find is unknown, and never met.' }),
    pr: S({ description: 'With "to": "done": the link of the PR that merged it.' }),
    replacedBy: S({ description: 'The person only. With "to": "rejected": the ticket that replaces it, so it is rejected as replaced.' }),
    moveBlockers: { type: 'boolean', description: 'With replacedBy: make the Triage and Ready tickets that wait for it wait for replacedBy instead.' }
  }, ['to'], { examples: [{ to: 'rejected', replacedBy: 'T-12', moveBlockers: true }] }),
  ProposalDecision: obj({
    decision: S({ enum: ['approve', 'decline'] }),
    moveBlockers: { type: 'boolean', description: 'With "approve" on a replace or merge: make the Triage and Ready tickets that wait for the ticket wait for the proposal\'s tickets instead.' }
  }, ['decision'], { examples: [{ decision: 'approve', moveBlockers: true }] }),
  TicketMoved: okWith({ ticket: ref('Ticket'), movedBlockers: list(S({ description: 'A ticket whose blocker moved.' })) }, ['ticket']),
  TicketAsk: obj({ question: S({ minLength: 1, maxLength: 1000 }) }, ['question'], { examples: [{ question: 'Why did you leave the retry out of the relay?' }] }),
  NewTicketNote: obj({ text: S({ minLength: 1, maxLength: 2000 }) }, ['text'], { examples: [{ text: 'The cause is in relay/tickets.ts, not relay/tasks.ts. Run bun run test first.' }] }),
  TicketEdit: obj({
    title: S({ minLength: 1, maxLength: 80 }),
    body: S({ maxLength: 8000 }),
    priority: S({ enum: PRIORITIES, description: 'A PM or the Lead needs its switch on to send this.' }),
    kind: orNull(S({ pattern: WORD, description: 'The person only.' })),
    labels: { type: ['array', 'string'], items: S({ pattern: WORD }), description: 'The person only. A list, or one string with commas between.' },
    mark: orNull(S({ enum: ['hold', ''], description: 'The person only. null or an empty string clears it.' })),
    holdReason: S({ maxLength: 200, description: 'The person only, with mark hold or on a ticket on hold: one line.' }),
    holdUntil: S({ pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'The person only: a day after today, YYYY-MM-DD. With mark hold and none given, it is 7 days on.' }),
    wake: orNull(obj({ kind: S({ enum: ['date', 'pr', 'run', 'ticket'] }), target: S() }, ['kind', 'target'], { description: 'The person only. For a parked ticket: set, change or clear (null) its wake condition.' })),
    repo: S({ description: 'The person only, on a Triage or Ready ticket: the folder of the git repo to work in. A ticket with no repo cannot start, and the Board says so.' }),
    container: { type: ['boolean', 'null'], description: 'The person only. true marks an epic that holds other tickets and is never started.' },
    parent: orNull(S({ maxLength: 64, description: 'The person or the standing PM, on a Triage or Ready ticket: a container ticket of the room or a Jira epic key KEY-N, not the ticket itself. null clears it.' })),
    noParentWhy: orNull(S({ maxLength: 200, description: 'The person or the standing PM, on a Triage or Ready ticket: one line. null clears it.' })),
    why: S({ description: 'Only the PM, with mark null alone: why the reason for the hold is gone.' }),
    shapes: list({ type: ['string', 'number'] }),
    base: S({ minLength: 1, description: 'The person only. A local branch with commits.' })
  }, [], { minProperties: 1, description: 'Any of these, saved together, or none when one is refused. A PM or the Lead sends only title, body and priority, and the PM may also send mark null with why, alone, after the hold\'s look again day.', examples: [{ title: 'Flaky test in tasks.test.ts on CI', priority: 'high' }] }),
  Task: obj({
    id: S({ pattern: '^[0-9a-f]{6}$' }),
    title: S(),
    state: S({ enum: STATES }),
    branch: orNull(S()),
    pr: orNull(S()),
    ticket: orNull(S()),
    repo: S(),
    base: orNull(S()),
    worktree: orNull(S()),
    desk: { type: ['object', 'null'] },
    briefed: B,
    devStopped: B,
    spendHold: { type: ['object', 'null'] },
    spentUsd: { type: ['number', 'null'] },
    spendCapUsd: { type: ['number', 'null'] },
    owner: { type: ['object', 'null'] },
    worker: { type: ['object', 'null'] },
    history: list(obj({ at: S(), type: S() }, ['at'])),
    createdAt: S(),
    updatedAt: S()
  }, ['id', 'title', 'state'], { description: 'A session\'s token gets only id, state, title, branch and pr.' }),
  TaskList: okWith({ states: list(S({ enum: STATES })), desks: list(S()), tasks: list(ref('Task')) }, ['tasks']),
  TaskOne: okWith({ task: ref('Task') }, ['task']),
  NewTask: obj({ title: S({ minLength: 1, maxLength: 80 }), repo: S(), brief: S(), base: S(), lead: B }, ['title'], { examples: [{ title: 'Fix the flaky test in tasks.test.ts', brief: 'Find why it fails about one run in ten on CI, and fix it.' }] }),
  TaskDesk: obj({ desk: S() }, ['desk'], { examples: [{ desk: 'docs' }] }),
  TaskMove: obj({ to: S({ enum: STATES }), note: S(), pr: S() }, ['to'], { examples: [{ to: 'in_review', note: 'The PR is open for review.' }] }),
  Session: obj({
    id: S({ pattern: '^[0-9a-f]{12}$' }),
    who: orNull(S()),
    cwd: S(),
    sessionId: S(),
    title: orNull(S()),
    role: orNull(S()),
    task: orNull(S()),
    pr: orNull(S()),
    lead: B,
    running: B,
    state: S({ description: 'working, waiting, idle, quiet or stuck, from its hooks.' }),
    startedAt: S()
  }, ['id', 'cwd', 'sessionId', 'lead', 'running', 'state']),
  KeysTicket: okWith({ ticket: S({ description: 'Open /terminals/{id}/keys?ticket= with it, once, within seconds.' }), seconds: N() }, ['ticket', 'seconds']),
  ReceiptPart: obj({ kind: S(), name: S(), bytes: N(), sha256: S(), how: S(), loaded: B, why: orNull(S()) }, ['kind', 'name', 'bytes', 'sha256', 'how', 'loaded']),
  Receipt: okWith({ receipt: obj({ sessionId: S(), role: orNull(S()), model: S(), claudeVersion: orNull(S()), at: S(), parts: list(ref('ReceiptPart')) }, ['sessionId', 'model', 'at', 'parts']) }, ['receipt']),
  UsageWindow: obj({ known: B, leftPercent: N(), resetsAt: S(), readAt: S() }, ['known']),
  ClaudeUsage: okWith({ readAt: orNull(S()), fiveHour: ref('UsageWindow'), sevenDay: ref('UsageWindow') }, ['readAt', 'fiveHour', 'sevenDay']),
  SessionList: okWith({ enabled: B, desks: N(), workerDesks: N(), home: S(), cwd: S(), terminals: list(ref('Session')), lead: { type: ['object', 'null'] }, wipLimit: N() }, ['enabled', 'terminals']),
  FloorRow: obj({
    terminal: S(),
    name: S(),
    role: S(),
    ticket: orNull(S()),
    title: orNull(S()),
    pr: orNull(S()),
    state: S(),
    safe: B,
    canStop: B,
    why: S(),
    seat: orNull(S({ description: 'lead for the Lead, pm for the PM the room keeps running, manager for the manager session, or null.' })),
    menu: orNull(obj({ text: S(), choices: list(S()), since: S() }, ['text', 'choices', 'since'])),
    stuckJobs: list(obj({ pid: N(), command: S(), minutes: N() }, ['pid', 'command', 'minutes'])),
    desk: { type: 'object' }
  }, ['terminal', 'name', 'role', 'state', 'safe', 'canStop', 'why']),
  Floor: okWith({ desks: N(), workerDesks: N(), sessions: list(ref('FloorRow')), ended: list(obj({ ticket: orNull(S()), task: S(), pr: S(), title: orNull(S()), mergeHold: orNull(S()) })), pm: obj({ trust: N(), trustName: S(), sortHours: N(), nextSortAt: orNull(S()) }), behind: orNull(obj({ merges: N(), since: N(), says: S() })), manager: { type: 'object', description: 'The manager seat: the trust level and its name, when the manager last lowered it, the cause it watches and whether the jam count fell after the fix, and the COO\'s last report.' }, leadEnded: { type: ['object', 'null'] }, mainRed: list(obj({ branch: S(), repo: S(), says: S() })) }, ['sessions']),
  NewJam: obj({
    kind: S({ enum: Object.keys(metricsPlanModule.JAM_KINDS) }),
    ticket: S({ maxLength: 300, description: 'Optional: the ticket, such as T-5.' }),
    pr: S({ maxLength: 300, description: 'Optional: the PR\'s address.' }),
    since: S({ maxLength: 40, description: 'Optional: when it got stuck, an ISO time.' }),
    fix: S({ minLength: 1, maxLength: 200, description: 'One line: what fixed it.' }),
    by: S({ maxLength: 40, description: 'Optional: who fixed it. you by default. The Lead\'s token always writes Lead.' }),
    outcome: S({ enum: ['fixed', 'passed', 'seen'], description: 'Optional: fixed by default.' }),
    blocked: N({ description: 'Optional: how many PRs a shared failure channel blocked.' }),
    worker: S({ enum: Object.keys(workerAlivePlanModule.WORKERS), description: 'Optional: the relay worker that fixed it, for a jam by the relay.' })
  }, ['kind', 'fix'], { examples: [{ kind: 'no-first-review', ticket: 'T-5', since: '2026-11-24T10:00:00.000Z', fix: 'Pressed Get a review.', by: 'you' }] }),
  Jam: obj({ at: S(), kind: S(), ticket: orNull(S()), pr: orNull(S()), since: orNull(S()), fix: S(), by: S(), outcome: S({ enum: ['fixed', 'passed', 'seen'] }), blocked: N(), worker: S({ enum: Object.keys(workerAlivePlanModule.WORKERS) }), cameBack: B }, ['at', 'kind', 'fix', 'by']),
  NewJamKind: obj({
    kind: S({ enum: Object.keys(metricsPlanModule.JAM_KINDS) }),
    status: S({ enum: ['fixed', 'fixed-not-live', 'handled', 'by-design', 'open'] }),
    ticket: S({ maxLength: 300, description: 'Optional: the ticket that fixed it.' }),
    pr: S({ maxLength: 300, description: 'Optional: the PR that fixed it.' }),
    commit: S({ maxLength: 64, description: 'The commit the fix needs to be live. Required for fixed-not-live.' })
  }, ['kind', 'status'], { examples: [{ kind: 'no-first-review', status: 'fixed-not-live', pr: 'https://github.com/o/r/pull/5', commit: 'abc1234' }] }),
  JamKind: obj({ kind: S(), status: S({ enum: ['fixed', 'fixed-not-live', 'handled', 'by-design', 'open'] }), ticket: orNull(S()), pr: orNull(S()), commit: orNull(S()), at: orNull(S()) }, ['kind', 'status']),
  JamKindOne: okWith({ kind: ref('JamKind') }, ['kind']),
  JamKindList: okWith({ statuses: list(S()), kinds: list(obj({ kind: S(), label: S(), status: S(), ticket: orNull(S()), pr: orNull(S()), commit: orNull(S()), at: orNull(S()) }, ['kind', 'label', 'status'])) }, ['statuses', 'kinds']),
  JamOne: okWith({ jam: ref('Jam') }, ['jam']),
  JamList: okWith({ range: S({ enum: ['1d', '7d', '30d'] }), keptDays: N(), kinds: { type: 'object' }, jams: list(ref('Jam')) }, ['range', 'jams']),
  NewLesson: obj({
    text: S({ minLength: 1, maxLength: 300, description: 'One line: the mistake, and what to do instead.' }),
    tier: S({ enum: ['rule', 'finding'], description: 'Optional: finding by default. A session\'s lesson is always a finding; only the person makes a rule.' }),
    repo: S({ maxLength: 201, description: 'Optional: owner/name, or all (the default).' }),
    roles: list(S({ enum: ['dev', 'reviewer', 'pm', 'lead', 'all'] })),
    check: orNull(S({ maxLength: 64, description: 'Optional: the ticket for the relay check that would enforce it.' })),
    ticket: S({ maxLength: 300, description: 'Optional: the ticket where the mistake was seen.' }),
    pr: S({ maxLength: 300, description: 'Optional: the PR where the mistake was seen.' }),
    quote: S({ maxLength: 300, description: 'Optional: the words it came from. A session\'s quote the relay cannot find is 422 quote_not_found.' }),
    sameAs: S({ maxLength: 64, description: 'Optional: the id of the lesson this mistake repeats. It adds a sighting to that lesson.' })
  }, ['text'], { examples: [{ text: 'Run bun run lint before the push.', roles: ['dev'], ticket: 'T-5', quote: 'lint failed in CI' }] }),
  LessonChange: obj({
    text: S({ minLength: 1, maxLength: 300 }),
    tier: S({ enum: ['rule', 'finding'] }),
    repo: S({ maxLength: 201 }),
    roles: list(S({ enum: ['dev', 'reviewer', 'pm', 'lead', 'all'] })),
    check: orNull(S({ maxLength: 64 })),
    cannotCheck: B,
    seen: obj({ ticket: S({ maxLength: 300 }), pr: S({ maxLength: 300 }), quote: S({ maxLength: 300 }) }),
    retire: S({ minLength: 1, maxLength: 100, description: 'The reason the lesson is retired.' })
  }, [], { examples: [{ tier: 'rule', check: 'T-9' }] }),
  Lesson: obj({
    id: S(), text: S(), tier: S({ enum: ['rule', 'finding'] }), repo: S(), roles: list(S()), source: S({ enum: ['person', 'session'] }),
    seen: list(obj({ at: S(), ticket: orNull(S()), pr: orNull(S()), quote: orNull(S()) }, ['at'])),
    check: orNull(S()), cannotCheck: B, retired: orNull(obj({ at: S(), reason: S() }, ['at', 'reason']))
  }, ['id', 'text', 'tier', 'repo', 'roles', 'source', 'seen', 'check', 'cannotCheck', 'retired']),
  LessonOne: okWith({ lesson: ref('Lesson'), repeated: B }, ['lesson']),
  Wait: obj({
    item: obj({ kind: S(), id: S() }, ['kind', 'id']), channel: S(), state: S(), owner: S(), code: S(), reason: S(), pr: orNull(S()), since: S(), lookAt: S(), step: N(), tries: N()
  }, ['item', 'channel', 'state', 'owner', 'code', 'reason', 'pr', 'since', 'lookAt', 'step', 'tries']),
  WaitList: okWith({ at: S(), waits: list(ref('Wait')) }, ['at', 'waits']),
  LessonList: okWith({ file: S(), on: B, lessons: list(ref('Lesson')) }, ['lessons']),
  Metrics: okWith({
    at: S(), range: S({ enum: ['1d', '7d', '30d'] }), days: N(), since: S(), keptDays: N(), bucketMinutes: N(),
    numbers: obj({ merged: N(), medianMinutes: orNull(N()), waitingOnYouHours: N(), stalledHours: N(), noHelpShare: orNull(N()), noPersonShare: orNull(N()), jamsFixedByHand: N(), quietMinutes: N() }, ['merged', 'waitingOnYouHours', 'stalledHours', 'jamsFixedByHand', 'quietMinutes']),
    merged: obj({ days: list(obj({ day: S(), autopilot: N(), person: N() }, ['day', 'autopilot', 'person'])) }, ['days']),
    perTicket: obj({ parts: { type: 'object' }, medianMinutes: orNull(N()), tickets: list(obj({ ticket: orNull(S()), mergedAt: S(), minutes: N(), parts: { type: 'object' } }, ['mergedAt', 'minutes', 'parts'])) }, ['tickets']),
    where: obj({ parts: { type: 'object' }, minutes: { type: 'object' } }, ['minutes']),
    outcomes: obj({ counts: { type: 'object' }, reasons: { type: 'object' }, stops: list(obj({ kind: S(), label: S(), retry: { type: 'boolean' }, count: N() }, ['kind', 'label', 'retry', 'count'])) }, ['counts', 'reasons', 'stops']),
    stalls: obj({ kinds: list(obj({ kind: S(), label: S(), count: N(), hours: N(), detected: obj({ count: N(), hours: N() }, ['count', 'hours']), hand: obj({ count: N(), hours: N() }, ['count', 'hours']) }, ['kind', 'count', 'hours', 'detected', 'hand'])) }, ['kinds']),
    waits: obj({ reasons: { type: 'object' }, days: list({ type: 'object' }), items: list(obj({ at: S(), minutes: N(), reason: S() }, ['at', 'minutes', 'reason'])) }, ['days', 'items']),
    rounds: obj({ prs: list(obj({ rounds: S(), count: N() }, ['rounds', 'count'])) }, ['prs']),
    desks: obj({ points: list(obj({ at: S(), working: N(), idle: N(), waiting: N(), stuck: N(), free: N() }, ['at'])) }, ['points']),
    load: obj({ points: list(obj({ at: S(), cpu: N(), memoryMb: N(), limitMb: N(), programMb: orNull(N()), cacheMb: orNull(N()), memoryShare: orNull(N()), cpuShare: orNull(N()), memoryPressure: orNull(N()), cpuPressure: orNull(N()), killed: B }, ['at'])), delay: obj({ points: list(obj({ at: S(), delayMs: N() }, ['at', 'delayMs'])) }, ['points']), baseline: obj({ current: orNull(obj({ key: obj({}), baseline: obj({}) }, [])), others: list(obj({})) }, ['current', 'others']), lowLoad: obj({ on: B, why: S(), marks: list(obj({ at: N(), on: B, why: S() }, ['at', 'on', 'why'])) }, ['on', 'why', 'marks']) }, ['points', 'delay', 'baseline', 'lowLoad']),
    relayFixed: obj({ days: list(S()), rows: list(obj({ worker: S(), workerLabel: S(), kind: S(), label: S(), days: list(N()), total: N() }, ['worker', 'workerLabel', 'kind', 'label', 'days', 'total'])) }, ['days', 'rows']),
    lead: obj({
      available: B,
      timeToAct: obj({ count: N(), medianMinutes: orNull(N()), slowest: list(obj({ ticket: orNull(S()), pr: orNull(S()), kind: S(), minutes: N() }, ['kind', 'minutes'])) }, ['count', 'slowest']),
      fixed: obj({ total: N(), kinds: list(obj({ kind: S(), label: S(), count: N() }, ['kind', 'count'])) }, ['total', 'kinds']),
      passed: obj({ total: N(), kinds: list(obj({ kind: S(), label: S(), count: N() }, ['kind', 'count'])) }, ['total', 'kinds']),
      neverActed: obj({ total: N(), kinds: list(obj({ kind: S(), label: S(), count: N() }, ['kind', 'count'])) }, ['total', 'kinds']),
      failures: obj({ channels: N(), prsBlocked: N(), medianHours: orNull(N()) }, ['channels', 'prsBlocked'])
    }, ['available', 'timeToAct', 'fixed', 'passed', 'neverActed', 'failures']),
    undone: obj({ total: N(), workers: list(obj({ worker: S(), count: N(), kinds: obj({ move: N(), ticket: N(), restart: N() }, ['move', 'ticket', 'restart']) }, ['worker', 'count', 'kinds'])), items: list(obj({ worker: S(), kind: S({ enum: ['move', 'ticket', 'restart'] }), ticket: orNull(S()), what: S(), undid: S(), at: S(), minutes: N() }, ['worker', 'kind', 'what', 'undid', 'at', 'minutes'])) }, ['total', 'workers', 'items']),
    findings: obj({ total: N(), fixNowShare: orNull(N()), labels: list({ type: 'object' }), days: list({ type: 'object' }), files: list({ type: 'object' }) }, ['total', 'labels', 'days', 'files']),
    skills: obj({ roles: { type: 'object' }, calls: N(), sessions: N(), selfReview: obj({ prs: N(), before: N(), after: N(), without: N(), share: orNull(N()) }, ['prs', 'before', 'after', 'without', 'share']), names: { type: 'object' }, verifyOwed: obj({ sessions: N(), owed: N(), ran: N() }, ['sessions', 'owed', 'ran']), starts: { type: 'object' } }, ['roles', 'calls', 'sessions', 'selfReview', 'names', 'verifyOwed', 'starts']),
    spend: obj({ estimate: B, prices: obj({ version: N(), checked: S(), label: S() }), roles: obj(Object.fromEntries(SPEND_ROLE_NAMES.map((r) => [r, SPEND_ROLE])), SPEND_ROLE_NAMES), tokens: N(), cost: SPEND_COST, costMerged: SPEND_COST, usdPerMerged: orNull(N()), noTicket: obj({ tokens: N(), input: N(), cacheWrite: N(), cacheRead: N(), output: N() }, ['tokens', 'input', 'cacheWrite', 'cacheRead', 'output']), days: list(SPEND_DAY), biggest: list(obj({ role: S(), ticket: orNull(S()), turns: N(), tokens: N(), input: N(), cacheWrite: N(), cacheRead: N(), output: N() }, ['role', 'ticket', 'turns', 'tokens', 'input', 'cacheWrite', 'cacheRead', 'output'])), mergedTickets: N(), tokensPerMerged: orNull(N()) }, ['estimate', 'roles', 'tokens', 'noTicket', 'days', 'biggest']),
    wakes: obj({ estimate: B, roles: { type: 'object' } }, ['estimate', 'roles']),
    refused: obj({ total: N(), limits: { type: 'object' }, counts: { type: 'object' }, days: list({ type: 'object' }) }, ['total', 'limits', 'counts', 'days']),
    form: obj({ total: N(), whole: N(), needDetail: N(), share: { type: ['number', 'null'] } }, ['total', 'whole', 'needDetail', 'share']),
    newTickets: obj({ total: N(), byRole: list({ type: 'object' }), merged: N(), perMergedPr: { type: ['number', 'null'] }, days: list({ type: 'object' }) }, ['total', 'byRole', 'merged', 'perMergedPr', 'days']),
    proposals: obj({ total: N(), outcomes: list({ type: 'object' }), sources: list({ type: 'object' }) }, ['total', 'outcomes', 'sources']),
    github: obj({ total: N(), sorts: { type: 'object' }, counts: { type: 'object' }, busiest: N(), hours: list({ type: 'object' }) }, ['total', 'sorts', 'counts', 'busiest', 'hours']),
    leftovers: obj({ total: N(), stops: N(), days: list({ type: 'object' }) }, ['total', 'stops', 'days']),
    headToHead: list({ type: 'object' }),
    shadow: obj({ agreement: list(obj({ rung: N(), kind: S({ description: 'A ticket kind, unknown, or all.' }), matches: N(), misses: N(), wrongMoves: N(), cases: N() }, ['rung', 'kind', 'matches', 'misses', 'wrongMoves', 'cases'])) }, ['agreement']),
    zero: obj({ target: N(), quietMinutes: N(), jamsFixedByHand: N(), days: list(obj({ day: S(), quietMinutes: N(), jamsFixedByHand: N() }, ['day', 'quietMinutes', 'jamsFixedByHand'])) }, ['target', 'quietMinutes', 'jamsFixedByHand', 'days']),
    traces: obj({ sessions: N(), keys: { type: 'object' }, totals: { type: 'object' }, days: { type: 'array', items: { type: 'object' } } }, ['sessions', 'keys', 'totals', 'days']),
    dora: obj({
      enough: B, minUpdates: N(), recordSince: orNull(S()), updatesKept: N(),
      deployment: obj({ available: B, count: N(), perDay: N() }, ['available', 'count', 'perDay']),
      leadTime: obj({
        available: B, count: N(), medianMinutes: orNull(N()), slowest: list(obj({ pr: N(), minutes: N() }, ['pr', 'minutes'])),
        ticketToMerge: obj({ count: N(), medianMinutes: orNull(N()), slowest: list(obj({ ticket: S(), minutes: N() }, ['ticket', 'minutes'])) }, ['count', 'medianMinutes', 'slowest'])
      }, ['available', 'count', 'medianMinutes', 'slowest', 'ticketToMerge']),
      changeFailure: obj({ available: B, updates: N(), failed: N(), failures: N(), kinds: obj({ redMain: N(), rollback: N(), revert: N() }, ['redMain', 'rollback', 'revert']), ratePercent: orNull(N()) }, ['available', 'updates', 'failed', 'failures', 'kinds', 'ratePercent']),
      restore: obj({ available: B, count: N(), open: N(), medianMinutes: orNull(N()), longestMinutes: orNull(N()) }, ['available', 'count', 'open', 'medianMinutes', 'longestMinutes'])
    }, ['enough', 'minUpdates', 'recordSince', 'updatesKept', 'deployment', 'leadTime', 'changeFailure', 'restore']),
    improving: obj({ available: B, since: orNull(S()), daysKept: N(), weeks: { type: 'object' }, measures: list(obj({ key: S(), name: S(), better: S({ enum: ['up', 'down'] }), unit: S(), first: orNull(N()), last: orNull(N()), now: orNull(N()), arrow: S(), verdict: S({ enum: ['better', 'worse', 'same', 'unknown'] }), sinceFirst: S(), line: S(), raw: S(), firstRaw: orNull(S()), countNow: orNull(N()), note: S(), firstDays: N(), lastDays: N(), nowDays: N() }, ['key', 'name', 'first', 'last', 'now', 'arrow', 'verdict', 'line', 'raw', 'firstRaw', 'countNow', 'note', 'firstDays', 'lastDays', 'nowDays'])), labels: list({ type: 'object' }) }, ['available', 'measures', 'labels']),
    moves: orNull(list(obj({ ticket: S(), title: S(), status: S(), measure: S(), outcome: S({ enum: ['kept', 'no change', 'no number', 'not yet'] }), was: orNull(N()), now: orNull(N()), unit: S(), at: orNull(S()) }, ['ticket', 'title', 'measure', 'outcome']))),
    pm: obj({ available: B, days: list({ type: 'object' }), checks: { type: 'object', description: 'Checks before a start in this range: byCode, answered by the relay with no PM turn; toPm, sent to the PM; unanswered, sent to the PM and not answered in time; days, the same by day.' } }, ['available', 'days', 'checks']),
    health: obj({
      memory: obj({ points: list(obj({ at: S(), usedMb: N(), currentMb: N(), limitMb: N() }, ['at', 'usedMb', 'currentMb', 'limitMb'])), peakMb: orNull(N()), events: list(obj({ at: S(), limitHits: N(), oomKills: N() }, ['at', 'limitHits', 'oomKills'])) }, ['points', 'peakMb', 'events']),
      processes: obj({ points: list(obj({ at: S(), claude: N(), chrome: N(), node: N(), nodeDone: N() }, ['at', 'claude', 'chrome', 'node', 'nodeDone'])) }, ['points']),
      groups: list(obj({ name: S(), count: N(), mb: N() }, ['name', 'count', 'mb'])),
      high: orNull(obj({ since: S(), percent: N() }, ['since', 'percent'])),
      uptime: obj({ containerSince: orNull(S()), hostSince: orNull(S()), relaySince: S(), reloads: N(), versions: obj({ relay: N(), host: orNull(N()), differs: B }, ['relay', 'host', 'differs']), warning: orNull(S()) }, ['containerSince', 'hostSince', 'relaySince', 'reloads', 'versions', 'warning']),
      host: orNull(obj({ memoryMb: N(), peakMb: orNull(N()), cpuSeconds: orNull(N()), held: N(), relayHolds: N(), zombies: N(), openFiles: orNull(N()), socketAnswers: B, restore: obj({ done: B, saved: N(), back: N(), failed: N() }, ['done', 'saved', 'back', 'failed']), warnings: list(S()) }, ['memoryMb', 'peakMb', 'cpuSeconds', 'held', 'relayHolds', 'zombies', 'openFiles', 'socketAnswers', 'restore', 'warnings'])),
      cgroups: obj({ enabled: B, ready: B, sessions: list(obj({ id: S(), memoryMb: orNull(N()), limitMb: orNull(N()), cpuSeconds: orNull(N()), oomKills: N() }, ['id', 'memoryMb', 'limitMb', 'cpuSeconds', 'oomKills'])) }, ['enabled', 'ready', 'sessions']),
      restarts: list(obj({ at: S(), cause: S({ enum: ['oom', 'restart', 'unknown'] }) }, ['at', 'cause'])),
      store: obj({ store: S({ enum: ['files', 'postgres'] }), lastSaveAt: orNull(S()), queue: N(), backup: orNull(obj({ at: orNull(S()), ok: orNull(B), error: orNull(S()) }, ['at', 'ok', 'error'])) }, ['store', 'lastSaveAt', 'queue', 'backup']),
      mirror: orNull(obj({ tickets: N(), queue: N(), oldest: orNull(S()), stuck: B, compare: orNull(obj({ at: S(), count: N() }, ['at', 'count'])) }, ['tickets', 'queue', 'oldest', 'stuck', 'compare'])),
      egress: obj({ mode: S({ enum: ['enforce', 'log'] }), days: N(), hosts: list(obj({ host: S(), count: N(), last: S(), reasons: list(S()) }, ['host', 'count', 'last', 'reasons'])) }, ['mode', 'days', 'hosts']),
      wip: obj({ tasks: list(obj({ id: S(), lastGoodAt: orNull(S()), error: orNull(S()) }, ['id', 'lastGoodAt', 'error'])) }, ['tasks']),
      ticketStore: orNull(obj({ store: S(), lastGoodReadAt: orNull(S()), lastError: orNull(S()), queue: N(), oldest: orNull(S()), since: orNull(S()) }, ['store', 'lastGoodReadAt', 'lastError', 'queue', 'oldest', 'since'])),
      records: orNull(obj({ at: orNull(S()), days: N(), checked: N(), complete: N(), share: orNull(N()), error: orNull(S()) }, ['at', 'days', 'checked', 'complete', 'share', 'error']))
    }, ['memory', 'processes', 'groups', 'high', 'uptime', 'host', 'restarts', 'store']),
    mutation: obj({ modules: list(obj({ module: S(), made: N(), caught: N(), percent: N() }, ['module', 'made', 'caught', 'percent'])) }, ['modules']),
    pauses: obj({ months: list(obj({ month: orNull(S()), pauses: N(), yes: N(), partly: N(), no: N(), none: N(), minutes: N() }, ['month', 'pauses', 'yes', 'partly', 'no', 'none', 'minutes'])), total: obj({ month: orNull(S()), pauses: N(), yes: N(), partly: N(), no: N(), none: N(), minutes: N() }, ['month', 'pauses', 'yes', 'partly', 'no', 'none', 'minutes']) }, ['months', 'total'])
  }, ['range', 'numbers', 'merged', 'perTicket', 'where', 'outcomes', 'stalls', 'waits', 'rounds', 'desks', 'load', 'lead', 'undone', 'skills', 'findings', 'spend', 'wakes', 'refused', 'newTickets', 'form', 'proposals', 'leftovers', 'github', 'zero', 'traces', 'pm', 'health', 'pauses', 'mutation', 'dora', 'improving', 'moves', 'shadow']),
  Command: obj({
    action: S({ minLength: 1, description: 'A command of the world, such as say or idle. GET /channels/{channel} lists them as unknown_action does.' }),
    wait: { type: ['boolean', 'string'], description: 'false sends it and answers at once with its id.' },
    timeout: { type: ['number', 'string'], description: 'Seconds to wait, 1 to 120, 30 by default.' },
    source: S()
  }, ['action'], { description: 'The command, with the fields its action takes.', examples: [{ action: 'say', who: 'marcus', text: 'Hello' }] }),
  CommandResult: obj({ id: S(), channel: S(), action: S(), status: S({ enum: ['pending', 'done'] }), ok: B }, ['id']),
  Event: obj({ rseq: N({ description: 'The relay\'s number for it, for ?since=.' }), receivedAt: S(), type: S() }, ['rseq', 'type']),
  EventList: okWith({ channel: S(), events: list(ref('Event')), lastEventSeq: N() }, ['events', 'lastEventSeq']),
  Verdict: obj({ kind: S({ enum: ['merge', 'fix'] }) }, ['kind'], { examples: [{ kind: 'merge' }] }),
  StartReview: obj({ pr: S({ description: 'A PR link, https://github.com/owner/repo/pull/1, of an open PR of a repo the room has a clone of.' }) }, ['pr'], { examples: [{ pr: 'https://github.com/acme/widgets/pull/42' }] }),
  ShadowSwitch: obj({ rung: N({ enum: [3, 4, 5], description: 'The rung: 3 the Lead starts tickets, 4 the Lead merges, 5 Autopilot.' }), on: B }, ['rung', 'on'], { examples: [{ rung: 5, on: true }] }),
  Shadow: okWith({
    window: N({ description: 'Minutes the person has to do what a rung would, before it counts as a wrong move.' }),
    rungs: list(obj({ rung: N(), name: S(), moves: list(S({ enum: ['start', 'merge'] })), on: B, active: B, since: orNull(S()) }, ['rung', 'name', 'moves', 'on', 'active', 'since'])),
    agreement: list(obj({ rung: N(), kind: S({ description: 'A ticket kind, unknown, or all.' }), matches: N(), misses: N(), wrongMoves: N(), cases: N() }, ['rung', 'kind', 'matches', 'misses', 'wrongMoves', 'cases'])),
    bars: list(obj({ rung: N(), state: S({ enum: ['met', 'not-yet', 'none'], description: 'Where shadow stands against the bar: met, not-yet, or none (no shadow run).' }), share: N({ description: 'Percent of settled cases that matched.' }), cases: N(), matches: N(), days: N(),
      bar: obj({ share: N(), cases: N(), days: N(), setAt: orNull(S({ description: 'When the bar was last set, or null while it is the default.' })) }, ['share', 'cases', 'days', 'setAt']),
      changedDuringRun: B }, ['rung', 'state', 'share', 'cases', 'matches', 'days', 'bar', 'changedDuringRun']))
  }, ['window', 'rungs', 'agreement', 'bars']),
  MergeRequest: obj({ pr: S({ description: 'The PR number or link.' }), why: S({ description: 'One line on why this PR merges now.' }) }, ['pr', 'why'], { examples: [{ pr: '7', why: 'Reviewed, green, no hold.' }] })
};

const REQUESTS = {
  'POST /tickets': 'NewTicket',
  'POST /tickets/{id}/edit': 'TicketEdit',
  'POST /tickets/{id}/note': 'NewTicketNote',
  'POST /tickets/{id}/ask': 'TicketAsk',
  'POST /tickets/{id}/move': 'TicketMove',
  'POST /tickets/{id}/proposal': 'ProposalDecision',
  'POST /tasks': 'NewTask',
  'POST /tasks/{id}/move': 'TaskMove',
  'POST /tasks/{id}/desk': 'TaskDesk',
  'POST /commands': 'Command',
  'POST /autopilot/verdict': 'Verdict',
  'POST /merge': 'MergeRequest',
  'POST /shadow': 'ShadowSwitch',
  'POST /reviews/start': 'StartReview',
  'POST /jams': 'NewJam',
  'POST /jams/kinds': 'NewJamKind',
  'POST /lessons': 'NewLesson',
  'PATCH /lessons/{id}': 'LessonChange'
};
const RESPONSES = {
  'GET /tickets': 'TicketList',
  'POST /tickets': 'TicketOne',
  'GET /tickets/{id}': 'TicketOne',
  'POST /tickets/{id}/edit': 'TicketOne',
  'POST /tickets/{id}/note': 'TicketOne',
  'POST /tickets/{id}/move': 'TicketMoved',
  'POST /tickets/{id}/proposal': 'TicketMoved',
  'GET /tasks': 'TaskList',
  'POST /tasks': 'TaskOne',
  'GET /tasks/{id}': 'TaskOne',
  'POST /tasks/{id}/move': 'TaskOne',
  'POST /tasks/{id}/desk': 'TaskOne',
  'GET /terminals': 'SessionList',
  'GET /terminals/usage': 'ClaudeUsage',
  'POST /terminals/{id}/keys-ticket': 'KeysTicket',
  'GET /terminals/{id}/receipt': 'Receipt',
  'GET /floor': 'Floor',
  'GET /metrics': 'Metrics',
  'GET /shadow': 'Shadow',
  'POST /shadow': 'Shadow',
  'POST /jams': 'JamOne',
  'GET /jams': 'JamList',
  'POST /jams/kinds': 'JamKindOne',
  'GET /jams/kinds': 'JamKindList',
  'GET /waits': 'WaitList',
  'GET /lessons': 'LessonList',
  'POST /lessons': 'LessonOne',
  'PATCH /lessons/{id}': 'LessonOne',
  'GET /events': 'EventList',
  'GET /commands/{id}': 'CommandResult'
};

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (types, v) => [].concat(types).some((t) => t === typeOf(v) || (t === 'number' && typeOf(v) === 'integer'));
const named = (at) => (at ? '"' + at + '"' : 'The body');

function check(schema, value, options?, at?) {
  const opts = options || {}, s = schema.$ref ? SCHEMAS[schema.$ref.split('/').pop()] : schema, out = [];
  if (s.type && !fits(s.type, value)) return [named(at) + ' is ' + [].concat(s.type).join(' or ') + ', not ' + typeOf(value) + '.'];
  if (!opts.typesOnly) {
    if ('const' in s && value !== s.const) out.push(named(at) + ' is ' + JSON.stringify(s.const) + '.');
    if (s.enum && !s.enum.includes(value)) out.push(named(at) + ' is one of ' + s.enum.map((x) => JSON.stringify(x)).join(', ') + '.');
    if (typeof value === 'string' && s.minLength !== undefined && value.length < s.minLength) out.push(named(at) + ' is empty.');
    if (typeof value === 'string' && s.maxLength !== undefined && value.length > s.maxLength) out.push(named(at) + ' is longer than ' + s.maxLength + ' characters.');
    if (typeof value === 'string' && s.pattern && !new RegExp(s.pattern).test(value)) out.push(named(at) + ' does not match ' + s.pattern + '.');
  }
  if (typeOf(value) === 'object') {
    if (!opts.typesOnly) {
      for (const k of s.required || []) if (value[k] === undefined) out.push('"' + (at ? at + '.' : '') + k + '" is missing.');
      if (s.minProperties && Object.keys(value).length < s.minProperties) out.push(named(at) + ' needs at least ' + s.minProperties + ' field.');
    }
    for (const [k, sub] of Object.entries(s.properties || {})) if (value[k] !== undefined) out.push(...check(sub, value[k], opts, (at ? at + '.' : '') + k));
  }
  if (Array.isArray(value) && s.items) value.forEach((x, i) => out.push(...check(s.items, x, opts, (at || 'item') + '[' + i + ']')));
  return out;
}

const TEMPLATE = (key) => { const [method, p] = key.split(' '); return { method, re: new RegExp('^' + p.replace(/\{\w+\}/g, '[^/]+') + '$') }; };
const MATCHERS = Object.entries(REQUESTS).map(([key, name]) => Object.assign(TEMPLATE(key), { key, name }));
function requestSchema(method, rest) {
  const m = MATCHERS.find((x) => x.method === method && x.re.test(rest));
  return m ? { key: m.key, name: m.name, schema: SCHEMAS[m.name] } : null;
}

export { SCHEMAS, REQUESTS, RESPONSES, check, requestSchema, ref };
