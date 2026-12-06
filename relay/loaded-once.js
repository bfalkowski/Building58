// The files that load once, and the words Update says when one changes (relay/update.js). A relay
// file needs the relay stopped and started by hand. A container start file needs the container
// restarted, since docker/start.sh runs it only then.
'use strict';
const RELAY_LOADED_ONCE = ['relay/supervisor.js', 'relay/session-host.js', 'relay/pty-bridge.py'];
const CONTAINER_LOADED_ONCE = ['relay/container-forward.js', 'relay/container-setup.js'];
const LOADED_ONCE = RELAY_LOADED_ONCE.concat(CONTAINER_LOADED_ONCE);

const onceSentence = (files, runs, fix) => (files.length ? ' ' + files.join(' and ') + (files.length > 1 ? ' changed too. They run ' : ' changed too. It runs ') + runs + ', so ' + fix + ' to use the new code.' : '');
const onceWords = (once) => {
  const list = once || [];
  return onceSentence(list.filter((f) => RELAY_LOADED_ONCE.includes(f)), 'until you stop the relay yourself', 'stop and start it once')
    + onceSentence(list.filter((f) => CONTAINER_LOADED_ONCE.includes(f)), 'only when the container starts', 'restart the container, or rebuild the image and start it,');
};
const onceIn = (files) => LOADED_ONCE.filter((f) => files.includes(f));

module.exports = { LOADED_ONCE, onceWords, onceIn };
