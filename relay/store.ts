// The one place the relay reads and writes a state file (a JSON file in the state folder, see state.ts).
// load: the parsed file, or the empty value when there is none. A file that cannot be read, or that
// fails the optional isShape check, is set aside as <file>.unreadable-<time> and the caller starts
// empty, with a line in the log that says why. isRecord, isRecordOfRecords (an object whose entries
// are all objects) and isRecordOfLists (an object whose entries are lists of objects) are the checks
// for a file of records. A file that is there is made 0600.
// save: the file is written to a temporary file (0600), fsynced, renamed over the old one, and the folder
// is fsynced, so a power loss leaves the old file or the new one, never an empty one. A new folder is 0700.
// It throws when the save fails: the caller says what could not be saved.
// write: the same for text that is not JSON.
// onSave: a listener told the path of each file save writes, after it is written. A test relay counts its
// saves with it (relay/test/count-saves.js).
// secure: the state folder is made (0700 if new) and set to 0700, and each file in it loses its group and other bits (a 0644 file becomes 0600, a script keeps its owner's execute bit), once at start.
// With a session user (relay/session-user.ts) the folder is 0711 instead: a session can pass through it to its
// own folders in it (docker/start.sh), but cannot list it, and its files stay 0600.
// A later move to another kind of store changes only this file.
import fs from 'fs';
import path from 'path';
import * as sessionUser from './session-user.ts';

function load(file, empty, isShape?) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value === null) return empty;
    if (isShape && !isShape(value)) throw new Error('it does not have the expected shape');
    try { fs.chmodSync(file, 0o600); } catch (e) { console.error('Could not make ' + file + ' private: ' + e.message); }
    return value;
  } catch (e) {
    if (e.code === 'ENOENT') return empty;
    const aside = file + '.unreadable-' + Date.now();
    try { fs.renameSync(file, aside); console.error('Could not read ' + file + ': ' + e.message + '. Kept it as ' + aside); } catch (e2) { console.error('Could not read ' + file + ' or keep it: ' + e.message); }
    return empty;
  }
}

const quietly = (fn) => { try { fn(); } catch (e) { return e; } return null; };

function syncFolder(dir) {
  const fd = fs.openSync(dir, 'r');
  quietly(() => fs.fsyncSync(fd));
  fs.closeSync(fd);
}

function write(file, text) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.tmp';
  const fd = fs.openSync(tmp, 'w', 0o600);
  let failed = quietly(() => { fs.writeFileSync(fd, text); fs.fsyncSync(fd); });
  const closed = quietly(() => fs.closeSync(fd));
  failed = failed || closed || quietly(() => fs.renameSync(tmp, file));
  if (failed) {
    quietly(() => fs.unlinkSync(tmp));
    throw failed;
  }
  quietly(() => syncFolder(dir));
}

const listeners: Function[] = [];
function onSave(listener: Function) { listeners.push(listener); }

function save(file, value, options?) {
  write(file, (options && options.compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)) + '\n');
  for (const listener of listeners) listener(file);
}

function secure(dir) {
  let names;
  const mode = sessionUser.on() ? 0o711 : 0o700;
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, mode); names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const d of names) {
    if (!d.isFile()) continue;
    const file = path.join(dir, d.name);
    try { fs.chmodSync(file, fs.statSync(file).mode & 0o700); } catch (e) { console.error('Could not make ' + file + ' private: ' + e.message); }
  }
}

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRecordOfRecords = (v) => isRecord(v) && Object.values(v).every(isRecord);

const isRecordOfLists = (v) => isRecord(v) && Object.values(v).every((list) => Array.isArray(list) && list.every(isRecord));
export { isRecord, isRecordOfRecords, isRecordOfLists, load, save, write, secure, onSave };
