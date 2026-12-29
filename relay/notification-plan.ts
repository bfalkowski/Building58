// What a Notification hook does to a session (relay/terminal.ts calls it), decided from the event and the session's state.
// A plain function with no side effects, so the tests give it each kind.
//
//   notificationAct(ev, state) -> 'idle' | 'question' | 'none'
//     idle_prompt makes a working session idle, and leaves any other state as it is. A permission_prompt or an
//     elicitation_dialog is a question. With no kind, a message that says it waits for input or is idle is not a
//     question, and any other message is. Every other kind (auth_success, say) changes nothing.
const QUESTION_KINDS = ['permission_prompt', 'elicitation_dialog'];
const asksQuestion = (ev) => ev.notification_type ? QUESTION_KINDS.includes(ev.notification_type) : !/waiting for your input|idle/i.test(ev.message || '');

function notificationAct(ev, state) {
  if (ev.notification_type === 'idle_prompt') return state === 'working' ? 'idle' : 'none';
  return asksQuestion(ev) ? 'question' : 'none';
}

export { notificationAct };
