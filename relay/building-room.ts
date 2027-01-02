// The room's id for the building page (docs/design/building-page.md). It is a random 32-character hex id made once, when first read
// (by Settings or by the first send, relay/building-beacon.ts), and kept in building-room.json in the state folder. It is not the repo name and not a secret.
// mismatchOf(url, id) says, in one line, when the address names another room id than this room's, because the page then refuses each send with 400.
// The address has the form https://<page host>/rooms/<room id>/state. An empty address, a bad one, or one of another form gives no warning.
// Tests: relay/test/building-room.test.ts.
import crypto from 'crypto';
import * as state from './state.ts';
import * as files from './store.ts';

const ROOM_FILE = state.file('building-room.json');

function roomId() {
  const saved = files.load(ROOM_FILE, {}, files.isRecord);
  if (typeof saved.id === 'string' && /^[0-9a-f]{32}$/.test(saved.id)) return saved.id;
  const id = crypto.randomBytes(16).toString('hex');
  files.save(ROOM_FILE, { id });
  return id;
}

function mismatchOf(url: unknown, id: string) {
  if (typeof url !== 'string' || !url) return '';
  let parts: string[];
  try { parts = new URL(url).pathname.split('/').filter(Boolean); } catch (e) { return ''; }
  if (parts[0] !== 'rooms' || !parts[1] || parts[1] === id) return '';
  return 'The address names another room id than this room\'s, so the page will refuse each send with 400. Use the address the page gives for ' + id + '.';
}

export { roomId, mismatchOf };
