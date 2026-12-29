// Test output and screenshots as files on a Jira issue (ticket 2258, part 7). The Evidence section of a PR description may name files, one for each line that starts
// "Attach:" and holds a path under the task's worktree (for example "Attach: evidence/test-output.txt" or "Attach: evidence/room.png"). observe(channel, task, { body }) reads them
// and attaches each one to the Jira issue of the task's ticket through sink.putAttachment(channel, ticket, { name, data }), data in base64.
//   files    a path must stay inside the worktree (no "..", no link out of it) and name a regular file of type txt, log, json, md, out, xml, png, jpg, jpeg, gif or webp. At most 8 lines are read.
//            A path that is missing, outside the worktree or of another type is left out and logged, and nothing else changes.
//   limit    RELAY_JIRA_ATTACH_LIMIT bytes (1000000 by default, options.limit). A file over it is not attached; one comment on the ticket names it and says it was left out.
//   scrub    a text file goes through the key scrub before it is sent, so what Jira holds has no key. A picture cannot be scrubbed: it is attached only when its bytes hold no key shape, else it is left out
//            and the comment says so. Names go through oneLine and the key scrub.
//   once     a file is attached once for its ticket, name and scrubbed content, also after a restart (RELAY_JIRA_ATTACHMENTS_FILE). The comment for left-out files is made once for the same list.
//   sink     any object with putAttachment and addNote. With the Jira store it is the store itself (through its queue); while Jira is the mirror it is { addNote: mirror.comment, putAttachment: mirror.attachment },
//            so both modes send the same. A sink that refuses is logged, the file is not marked, and the next call tries again; observe never throws, and the queue goes on (2253).
// Tests: relay/test/jira-attachments.test.ts.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import * as state from './state.ts';
import * as files from './store.ts';
import { claim } from './lockfile.ts';
import { oneLine } from './clean.ts';
import { scrub } from './scrub.ts';
import { evidenceOf } from './jira-comments.ts';

const DEFAULT_LIMIT = 1000000, MAX_FILES = 8;
const TEXT = new Set(['txt', 'log', 'json', 'md', 'out', 'xml']), PICTURE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);
const text = (value: any, limit: number) => oneLine(scrub(String(value || '')), limit);

export function pathsOf(body: string): string[] {
  const out: string[] = [];
  for (const line of evidenceOf(body).split(/\r?\n/)) {
    const m = /^\s*(?:[-*]\s+)?attach:\s*`?([^`\s]+)`?\s*$/i.exec(line);
    if (m && !out.includes(m[1])) out.push(m[1]);
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

type Read = { name: string; data: Buffer } | { name: string; why: string; left?: boolean };

export function read(root: string, rel: string, limit: number): Read {
  const name = text(path.basename(rel), 120) || 'file';
  const ext = path.extname(rel).slice(1).toLowerCase();
  if (!TEXT.has(ext) && !PICTURE.has(ext)) return { name, why: 'its type is not one the room attaches' };
  let real: string, base: string;
  try { base = fs.realpathSync(root); real = fs.realpathSync(path.resolve(base, rel)); } catch { return { name, why: 'it was not found' }; }
  if (path.isAbsolute(rel) || real !== base && !real.startsWith(base + path.sep)) return { name, why: 'it is outside the worktree' };
  const stat = fs.statSync(real);
  if (!stat.isFile()) return { name, why: 'it is not a file' };
  if (stat.size > limit) return { name, left: true, why: 'it is ' + stat.size + ' bytes, over the limit of ' + limit + ' bytes' };
  const raw = fs.readFileSync(real);
  if (TEXT.has(ext)) return { name, data: Buffer.from(scrub(raw.toString('utf8')), 'utf8') };
  const latin = raw.toString('latin1');
  if (scrub(latin) !== latin) return { name, left: true, why: 'its bytes hold a key shape that cannot be scrubbed from a picture' };
  return { name, data: raw };
}

function create(options: { sink: any; file?: string; log?: Function; limit?: number; env?: Record<string, string | undefined> }) {
  const file = options.file || state.file('jira-attachments.json', 'RELAY_JIRA_ATTACHMENTS_FILE');
  const log = options.log || ((line: string) => console.error(line));
  const env = options.env || process.env;
  const given = Number(options.limit !== undefined ? options.limit : env.RELAY_JIRA_ATTACH_LIMIT);
  const limit = Number.isInteger(given) && given > 0 ? given : DEFAULT_LIMIT;
  const owns = claim(file);
  const done = new Set<string>(Object.keys(owns ? files.load(file, {}, files.isRecord) as Record<string, unknown> : {}));
  const save = () => {
    if (!owns) return;
    try { files.save(file, Object.fromEntries([...done].map((k) => [k, 1]))); } catch (e) { log('Could not save the Jira attachments file ' + file + ': ' + e.message); }
  };
  const sink = options.sink;
  async function once(key: string, send: () => Promise<any>, what: string) {
    if (done.has(key)) return;
    done.add(key);
    try {
      await send();
      save();
    } catch (e) {
      done.delete(key);
      log('Could not ' + what + ' in Jira: ' + text(e && e.message, 200));
    }
  }
  async function observe(channel: string, task: any, got: { body?: string }) {
    try {
      if (!task || !task.ticket || !task.worktree || typeof sink.putAttachment !== 'function') return;
      const slot = channel + '/' + task.ticket + ' ' + (task.ticketAt || '');
      const left: string[] = [];
      for (const rel of pathsOf(got && got.body || '')) {
        const one = read(task.worktree, rel, limit);
        if (!('data' in one)) {
          if (one.left) left.push(one.name + ': ' + one.why);
          else log('Not attaching ' + one.name + ' to ' + task.ticket + ' in Jira: ' + one.why + '.');
          continue;
        }
        const hash = crypto.createHash('sha256').update(one.data).digest('hex');
        await once(slot + ' file ' + one.name + ' ' + hash, () => sink.putAttachment(channel, task.ticket, { name: one.name, data: one.data.toString('base64') }), 'attach ' + one.name + ' to ' + task.ticket);
      }
      if (left.length && typeof sink.addNote === 'function') {
        const words = 'Not attached: ' + left.join('; ') + '. The rest of the evidence is in the PR.';
        await once(slot + ' left ' + crypto.createHash('sha256').update(words).digest('hex'), () => sink.addNote(channel, task.ticket, { by: 'the relay', text: oneLine(words, 800) }), 'comment on the files left out of ' + task.ticket);
      }
    } catch (e) {
      log('Could not attach files to ' + (task && task.ticket) + ' in Jira: ' + text(e && e.message, 200));
    }
  }
  return { observe };
}

export { create };
