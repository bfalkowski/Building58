// Whether a Lead's brief waits (relay/terminal.ts types it), decided from what the relay knows of the session.
// A plain function with no side effects, so the tests give it each state.
//
//   briefHeld({ state, spoke, hooked }) -> boolean
//     The brief is never typed on a guess. It waits while the session is not idle (a question may be up, or a
//     turn may run), and while it has been spoken to but no hook ever reached the relay, since it may be at a question.
//     A session nobody has spoken to has nothing open, so it needs no hook.
const briefHeld = (t) => t.state !== 'idle' || !!(t.spoke && !t.hooked);

export { briefHeld };
