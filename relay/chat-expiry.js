// Which archived ticket chat channels are old enough to delete (relay/chat.js). It has no side effects and takes
// the time as an argument, so a test can load it with a clock it controls.
'use strict';
const DAY_MS = 24 * 60 * 60 * 1000;
function expired(rooms, now, days) {
  if (!(days > 0)) return [];
  return rooms.filter((r) => {
    if (r.kind !== 'ticket' || !r.archived) return false;
    const at = Date.parse(r.archived.at);
    return Number.isFinite(at) && now - at >= days * DAY_MS;
  });
}
module.exports = { expired, DAY_MS };
