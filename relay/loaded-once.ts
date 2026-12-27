// The files that load once, and the words Update says when one changes (relay/update.ts). A relay
// file needs the relay stopped and started by hand. A container start file needs the container
// restarted, since docker/start.sh runs it only then.
//
// The session host is the exception to the first. When Update restarts the relay and the host's code changed, the
// supervisor hands the live sessions to a new host (relay/supervisor.ts, relay/session-host.ts), so none ends. It
// says how it went in RELAY_HOST_HANDOFF, which update.ts passes as the second argument of onceWords: capable
// (the supervisor can hand over), ok (it did), failed or nothing (an older supervisor, or the handoff did not
// work). Only the last two still ask for a stop and start for relay/session-host.ts, and the other files of the
// first list always do. Before the restart update.ts passes beforeRestart(value), which says capable for any value, so a
// stale ok or failed from the last Update does not change the words. Tests: relay/test/update-container-files.test.ts.
const RELAY_LOADED_ONCE = ['relay/supervisor.ts', 'relay/session-host.ts', 'relay/pty-bridge.py'];
const CONTAINER_LOADED_ONCE = ['relay/container-forward.ts', 'relay/container-setup.ts'];
const LOADED_ONCE = RELAY_LOADED_ONCE.concat(CONTAINER_LOADED_ONCE);

const onceSentence = (files, runs, fix) => (files.length ? ' ' + files.join(' and ') + (files.length > 1 ? ' changed too. They run ' : ' changed too. It runs ') + runs + ', so ' + fix + ' to use the new code.' : '');
const HOST_FILE = 'relay/session-host.ts';
const handed = (handoff) => handoff === 'capable' || handoff === 'ok';
const hostWords = (list, handoff) => (list.includes(HOST_FILE) && handed(handoff)
  ? ' ' + HOST_FILE + ' changed too. ' + (handoff === 'ok' ? 'The session host handed its sessions to a new host, so none ended.' : 'Update hands the sessions to a new host when the relay restarts, so none ends.')
  : '');
const onceWords = (once, handoff?) => {
  const list = once || [];
  return onceSentence(list.filter((f) => RELAY_LOADED_ONCE.includes(f) && !(f === HOST_FILE && handed(handoff))), 'until you stop the relay yourself', 'stop and start it once')
    + hostWords(list, handoff)
    + onceSentence(list.filter((f) => CONTAINER_LOADED_ONCE.includes(f)), 'only when the container starts', 'restart the container, or rebuild the image and start it,');
};
const beforeRestart = (handoff) => (handoff ? 'capable' : undefined);
const onceIn = (files) => LOADED_ONCE.filter((f) => files.includes(f));

export { LOADED_ONCE, onceWords, onceIn, beforeRestart };
