// The one place the relay reads and writes a state file (a JSON file in the state folder, see state.ts).
// load: the parsed file, or the empty value when there is none. A file that cannot be read, or that
// fails the optional isShape check, is set aside as <file>.unreadable-<time> and the caller starts
// empty, with a line in the log that says why. isRecord, isRecordOfRecords (an object whose entries
// are all objects) and isRecordOfLists (an object whose entries are lists of objects) are the checks
// for a file of records. isRecordOf(check) is an object whose entries all pass check, for a store whose
// entries need a part: each store checks the shape of its entries, not only the top level, so a file with a null
// entry, or an entry without the list or object the store reads first, is set aside at start. A file that is there is made 0600.
// save: the file is written to a temporary file (0600), fsynced, renamed over the old one, and the folder
// is fsynced, so a power loss leaves the old file or the new one, never an empty one. A new folder is 0700.
// It throws when the save fails: the caller says what could not be saved.
// write: the same for text that is not JSON.
// read: the text of a JSON-lines log (one JSON value a line), or null when there is none. append: one line added to a log
// (the folder is made 0700, the file is 0600). A log is read once at start and appended to after, as lessons.jsonl and
// shadow.jsonl are. hook-queue.jsonl is not: a hook writes it while the relay is down, so it stays a file.
// Store: the interface callers and tests are given: load, save, write, secure, read and append, as above. files() is the store
// that keeps the JSON files, the default. relay/store-postgres.ts is the other, chosen at start by relay/store-start.ts (RELAY_STORE=postgres,
// see state.ts for how to switch). The exports load, save, write, secure, read and append pass to the store in
// use. inUse() gives the store in use, and use(store) puts another in its place; a test relay counts its saves by
// wrapping the store in use (relay/test/count-saves.js), and does not overwrite save. A store that keeps its
// state elsewhere is another Store behind use.
// secure: the state folder is made (0700 if new) and set to 0700, and each file in it loses its group and other bits (a 0644 file becomes 0600, a script keeps its owner's execute bit), once at start.
// With a session user (relay/session-user.ts) the folder is 0711 instead: a session can pass through it to its
// own folders in it (docker/start.sh), but cannot list it, and its files stay 0600.
// flushWithin(store, ms): waits for a store's flush for at most ms (the worker uses it at shutdown, 5 seconds).
// A later move to another kind of store changes only this file.
import fs from 'fs';
import path from 'path';
import * as sessionUser from './session-user.ts';

function loadFile(file, empty, isShape?) {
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

function writeFile(file, text) {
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

function saveFile(file, value, options?) {
  writeFile(file, (options && options.compact ? JSON.stringify(value) : JSON.stringify(value, null, 2)) + '\n');
}

function secureDir(dir) {
  let names;
  const mode = sessionUser.on() ? 0o711 : 0o700;
  try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, mode); names = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
  for (const d of names) {
    if (!d.isFile()) continue;
    const file = path.join(dir, d.name);
    try { fs.chmodSync(file, fs.statSync(file).mode & 0o700); } catch (e) { console.error('Could not make ' + file + ' private: ' + e.message); }
  }
}

function readFile(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read ' + file + ': ' + e.message);
    return null;
  }
}

function appendFile(file, line) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.appendFileSync(file, line + '\n', { mode: 0o600 });
}

type Store = { load: typeof loadFile; save: typeof saveFile; write: typeof writeFile; secure: typeof secureDir; read: typeof readFile; append: typeof appendFile };

const files = (): Store => ({ load: loadFile, save: saveFile, write: writeFile, secure: secureDir, read: readFile, append: appendFile });
let current: Store = files();
const inUse = (): Store => current;
async function flushWithin(kept: Store & { flush?: () => Promise<void> }, ms: number): Promise<boolean> {
  if (!kept.flush) return true;
  let timer;
  const limit = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), ms); });
  try { return await Promise.race([kept.flush().then(() => true), limit]); } catch (e) { return false; } finally { clearTimeout(timer); }
}
function use(store: Store): Store { const before = current; current = store; return before; }

const load: Store['load'] = (file, empty, isShape?) => current.load(file, empty, isShape);
const save: Store['save'] = (file, value, options?) => current.save(file, value, options);
const write: Store['write'] = (file, text) => current.write(file, text);
const secure: Store['secure'] = (dir) => current.secure(dir);
const read: Store['read'] = (file) => current.read(file);
const append: Store['append'] = (file, line) => current.append(file, line);

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isRecordOf = (isEntry) => (v) => isRecord(v) && Object.values(v).every(isEntry);
const isRecordOfRecords = isRecordOf(isRecord);
const isListOfRecords = (v) => Array.isArray(v) && v.every(isRecord);
const isRecordOfLists = isRecordOf(isListOfRecords);
export type { Store };
export { flushWithin, isRecord, isRecordOf, isListOfRecords, isRecordOfRecords, isRecordOfLists, load, save, write, secure, read, append, files, use, inUse };
