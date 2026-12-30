// Update's steps: while RELAY_ROLLBACK=1, Update takes main forward one merge at a time, not straight
// to the latest (relay/update.ts). This lists the steps and keeps the loop in a file, since a step that
// changes relay files ends the relay, and the next relay carries the loop on once its check passes
// (relay/rollback.ts). A record for another folder reads as none. resume is pure, so its rules are
// tested on their own.
// A commit that failed its check TRIES times (rollback.history, strikes) is not tried again. route(all, history) drops it and
// every step before the head, so a newer head goes in past it at one step, and take is empty when the head itself is out of tries.
// blockedWords says why, for the log and for the answer to Update. A newer head is taken only when it changes a relay file against the blocked
// commit (relay/update.ts, startLoop), since a head that does not carries the same broken code.
import fs from 'fs';
import * as state from './state.ts';
import * as files from './store.ts';
import * as tasks from './tasks.ts';

const FILE = () => state.file('update-steps.json', 'RELAY_UPDATE_STEPS_FILE');
const LIMIT = () => Math.min(100, Math.max(1, Math.floor(Number(process.env.RELAY_UPDATE_STEPS)) || 20));
const STALE = 15 * 60 * 1000;

const prOf = (subject) => { const m = /^Merge pull request #(\d+)\b/.exec(subject || '') || /\(#(\d+)\)$/.exec(subject || ''); return m ? Number(m[1]) : null; };

async function list(dir, from, to) {
  if (from === to) return [];
  const out = await tasks.git(dir, ['log', '--first-parent', '--reverse', '--format=%H%x09%P%x09%s', from + '..' + to]);
  const commits = out.split('\n').filter(Boolean).map((line) => { const [sha, parents, ...rest] = line.split('\t'); return { sha, merge: parents.split(' ').length > 1, subject: rest.join('\t') }; });
  const steps = commits.filter((c) => c.merge).map((c) => ({ sha: c.sha, pr: prOf(c.subject), subject: c.subject }));
  if (!steps.length || steps[steps.length - 1].sha !== to) {
    const last = commits[commits.length - 1];
    steps.push({ sha: to, pr: prOf(last && last.subject), subject: last ? last.subject : '' });
  }
  return steps;
}
const name = (s) => (s.pr ? 'PR ' + s.pr : 'commit ' + s.sha.slice(0, 7));
const names = (list) => list.map(name).join(', ');

const TRIES = 2;
const strikes = (history, sha) => (Array.isArray(history) ? history : []).filter((r) => r && r.failed === sha).length;
function route(all, history) {
  const blockedAt = all.map((s) => strikes(history, s.sha) >= TRIES).lastIndexOf(true);
  if (blockedAt < 0) return { take: all, blocked: null, jump: false };
  const after = all.slice(blockedAt + 1);
  return { take: after.slice(-1), blocked: all[blockedAt], jump: after.length > 0 };
}
const blockedWords = (blocked, newer) => name(blocked) + ' (' + blocked.sha.slice(0, 7) + ') failed its check ' + TRIES + ' times, so Update does not try it again. '
  + (newer ? 'The newer main changes no relay file since it, so it holds the same code.' : 'It waits until a newer commit changes a relay file.');

function read(dir) {
  try { const s = files.load(FILE(), null); return s && s.dir === dir && Array.isArray(s.steps) ? s : null; } catch (e) { return null; }
}
function write(loop) {
  files.save(FILE(), loop);
}
function clear() { try { fs.unlinkSync(FILE()); return true; } catch (e) { return false; } }

function resume(loop, { loaded, back = undefined, now }) {
  if (!loop) return { go: 'none' };
  const step = loop.steps[loop.at];
  if (!step) return { go: 'drop', why: 'it had no step left' };
  if (now - Date.parse(loop.restartAt) > STALE) return { go: 'drop', why: 'its restart was more than 15 minutes ago, so this relay was started by hand' };
  if (back && back.failed === step.sha) return { go: 'failed', step, why: back.why };
  if (loaded === step.sha) return { go: 'check', step };
  return { go: 'drop', why: 'this relay runs ' + String(loaded).slice(0, 7) + ', not ' + step.sha.slice(0, 7) + ', the step it restarted for' };
}

export { TRIES, strikes, route, blockedWords, FILE, LIMIT, STALE, list, prOf, name, names, read, write, clear, resume };
