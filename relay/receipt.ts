// A context receipt: what a session was given, by size and hash, never by content. When a session does the
// wrong thing, the receipt says which version of each part it had and whether it loaded. It is kept in the
// state folder, in receipts/<session id>.json, and the room page shows it for a running session
// (GET /channels/{channel}/terminals/{id}/receipt, relay key only: a session's token gets 401).
//
// A receipt is { sessionId, role, model, claudeVersion, at, parts }. A part is { kind, name, bytes, sha256, how,
// loaded, why }. kind is brief (a piece of the typed brief), skill, lesson, claude-md or settings. how is typed
// (the relay typed it into the session), flag (the --append-system-prompt of a Dev's rules), settings (the --settings argument) or file (Claude Code or the session reads
// it from a file). sha256 is the hash of the part's bytes. why is a short reason, set only when loaded is false.
// A Dev started from a task gets its brief, lesson and skill parts from relay/tasks.ts. The Lead, the PM, a reviewer, the manager, the COO
// and the security officer get theirs from relay/seat-receipt.ts, from their briefs made in named parts (relay/brief-parts.ts): the same
// kinds, and the lesson parts only where the brief carries lessons (a reviewer's). The PM's per-ticket check and sort prompts are not parts.
// A receipt that cannot be written is logged and the session starts anyway: a receipt never stops work.
// The receipt holds no text of a part: not the part, not a prefix of it.
//
// What loaded means, and what it cannot tell:
//   flag       loaded when the session started: the relay passed it in the start arguments, and again on each resume.
//   typed      loaded when the delivery of the brief says delivered (relay/delivery.ts): the text went into the session
//              and a turn began. Until then it is false with why "not delivered yet".
//   settings   loaded when the session started: the relay passed it, and Claude Code reads it at start.
//   file       a skill or CLAUDE.md is loaded when the relay could read the file when the brief was made, and not loaded
//              when the file was missing or unreadable. Claude Code's own read of it is not seen.
// So loaded means delivered and readable, not read by the model, and a skill's loaded does not say it was called.
// A lesson part is hashed from "id text", the line the brief types, so a changed lesson changes its hash.
//
//   part(kind, name, text, how, loaded?, why?)    a typed or settings part from its text
//   filePart(kind, name, file, how?)              a file part: size and hash of the file, or loaded false when it cannot be read
//   begin(sessionId, info)                        starts a receipt, or for a resumed session updates it (a null model or a null claudeVersion keeps the old one)
//   add(sessionId, parts)                         adds parts, a part with the same kind and name is replaced
//   version(sessionId, v)                         fills in the Claude Code version when it was not known at the start
//   delivered(sessionId, ok, why?)                marks each typed part as loaded, or not loaded with why
//   read(sessionId)                               the receipt, or null
//   prune(now?)                                   deletes each receipt file last written more than KEEP_DAYS (30) ago, and returns how many; begin runs it
//                                                 at most once an hour, so the folder does not grow without end. A failure to delete is logged, never thrown.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import * as state from './state.ts';
import * as files from './store.ts';

type Part = { kind: string; name: string; bytes: number; sha256: string; how: string; loaded: boolean; why: string | null };
type Receipt = { sessionId: string; role: string | null; model: string; claudeVersion: string | null; at: string; parts: Part[] };

const KEEP_DAYS = 30, PRUNE_EVERY = 60 * 60 * 1000;
let prunedAt = 0;
const sha = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const dir = () => path.join(state.dir(), 'receipts');
const fileOf = (sessionId: string) => path.join(dir(), String(sessionId).replace(/[^\w.-]/g, '_') + '.json');

function part(kind: string, name: string, text: string, how: string, loaded = true, why?: string): Part {
  return { kind, name, bytes: Buffer.byteLength(text), sha256: sha(text), how, loaded, why: loaded ? null : why || 'not loaded' };
}

function filePart(kind: string, name: string, file: string | null, how = 'file'): Part {
  let data: Buffer | null = null;
  try { if (file) data = fs.readFileSync(file); } catch (e) { data = null; }
  if (!data) return { kind, name, bytes: 0, sha256: sha(''), how, loaded: false, why: file ? 'the file could not be read' : 'no file was found' };
  return { kind, name, bytes: data.length, sha256: sha(data), how, loaded: true, why: null };
}

function read(sessionId: string): Receipt | null {
  const got = files.load(fileOf(sessionId), null, (v) => files.isRecord(v) && Array.isArray(v.parts)) as Receipt | null;
  return got && got.sessionId === sessionId ? got : null;
}
function write(r: Receipt) {
  try {
    files.secure(dir());
    files.save(fileOf(r.sessionId), r);
  } catch (e) { console.error('Could not keep the receipt of session ' + r.sessionId + ': ' + e.message); }
}

function prune(now = Date.now()) {
  let gone = 0;
  let names: string[] = [];
  try { names = fs.readdirSync(dir()); } catch (e) { return 0; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir(), name);
    try {
      if (now - fs.statSync(file).mtimeMs <= KEEP_DAYS * 86400000) continue;
      fs.rmSync(file);
      gone++;
    } catch (e) { console.error('Could not prune the receipt ' + name + ': ' + e.message); }
  }
  return gone;
}

function begin(sessionId: string, info: { role: string | null; model: string | null; claudeVersion: string | null; parts: Part[] }) {
  if (Date.now() - prunedAt > PRUNE_EVERY) { prunedAt = Date.now(); prune(); }
  const was = read(sessionId);
  if (was) {
    if (info.model) was.model = info.model;
    if (info.claudeVersion) was.claudeVersion = info.claudeVersion;
    for (const p of info.parts) was.parts = was.parts.filter((x) => !(x.kind === p.kind && x.name === p.name)).concat(p);
    write(was);
    return was;
  }
  const r: Receipt = { sessionId, role: info.role, model: info.model || 'default', claudeVersion: info.claudeVersion, at: new Date().toISOString(), parts: info.parts };
  write(r);
  return r;
}

function add(sessionId: string, parts: Part[]) {
  const r = read(sessionId);
  if (!r) return null;
  for (const p of parts) r.parts = r.parts.filter((x) => !(x.kind === p.kind && x.name === p.name)).concat(p);
  write(r);
  return r;
}

function version(sessionId: string, claudeVersion: string) {
  const r = read(sessionId);
  if (!r || r.claudeVersion) return null;
  r.claudeVersion = claudeVersion;
  write(r);
  return r;
}

function delivered(sessionId: string, ok: boolean, why?: string) {
  const r = read(sessionId);
  if (!r) return null;
  for (const p of r.parts) if (p.how === 'typed') { p.loaded = ok; p.why = ok ? null : why || 'not delivered'; }
  write(r);
  return r;
}

export type { Part, Receipt };
export { sha, part, filePart, begin, add, version, delivered, read, fileOf, prune, KEEP_DAYS };
