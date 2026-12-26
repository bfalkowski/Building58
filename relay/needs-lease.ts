// The room page's lease on Needs you. While the page is open and focused, office/needs-you.js posts
// POST /channels/<channel>/needs-you/lease every 30 seconds (relay/needs-you.ts), and each post holds the lease for 75 seconds,
// so one missed post does not drop it. While any lease is held, relay/needs-alert.ts sends no push, since the person is looking at the room.
// Kept in memory.
const LEASE_MS = 75 * 1000;
let until = 0;

const renew = (now = Date.now()) => { until = Math.max(until, now + LEASE_MS); };
const held = (now = Date.now()) => until > now;

export { renew, held, LEASE_MS };
