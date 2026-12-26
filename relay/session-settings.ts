// The --settings argument a session starts with. Claude Code takes either the settings as JSON or the path of
// a file that holds them. Linux refuses to start a program when one argument is longer than 128 KB (E2BIG),
// and a Dev's settings deny Edit and Write in every other checkout of its repo (relay/seat-folder.ts), so a
// repo with 1,000 checkouts makes them about 500 KB. So settings up to INLINE bytes go as JSON, as before, and
// longer ones go in a file: in the shared folder with a session user (relay/session-user.ts), which a session
// can read but not change, and in the state folder without one. forget() removes a session's file when it ends.
import fs from 'fs';
import path from 'path';
import * as files from './store.ts';
import * as sessionUser from './session-user.ts';

const INLINE = 32 * 1024;

function fileOf(id, stateDir, env?) {
  return path.join(sessionUser.shared(env) || stateDir, 'settings-' + String(id).replace(/[^\w.-]/g, '_') + '.json');
}

function arg(settings, id, stateDir, env?) {
  const json = JSON.stringify(settings);
  if (Buffer.byteLength(json) <= INLINE) return json;
  const file = fileOf(id, stateDir, env);
  files.write(file, json);
  if (sessionUser.shared(env)) fs.chmodSync(file, 0o644);
  return file;
}

function forget(id, stateDir, env?) {
  try { fs.unlinkSync(fileOf(id, stateDir, env)); } catch (e) { if (e.code !== 'ENOENT') console.error('Could not remove the settings file of session ' + id + ': ' + e.message); }
}

export { arg, forget, fileOf, INLINE };
