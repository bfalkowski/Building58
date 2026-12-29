// The folder a watching session starts in, and the second wall around the relay's own folder.
// The manager and the security officer do not work on code, so they start in a small folder of their own
// under the state folder (not the relay's folder), and their settings deny Edit and Write under the
// relay's folder. A change there runs at the next reload, and a changed tracked file stops an Update.
// The Lead has the same wall. It starts in the room's repo folder (relay/repo-folder.ts), and only when that
// is the relay's folder or inside it does outside() move it to a folder of its own in seats, for a new
// Lead and for a restored one (relay/terminal.ts start). The COO still starts in the relay's folder. With a session
// user (relay/session-user.ts), the seats folder and each seat's folder belong to that user, so the
// session can start there while the rest of the state folder stays closed to it.
// Claude Code asks "Do you trust this folder?" the first time it opens one, and nothing answers that in a
// session, so a seat in a new folder would sit there and send no hook. dirOf() marks the seat's folder trusted
// (projects, hasTrustDialogAccepted, in CLAUDE_CONFIG_DIR/.claude.json, the file container-setup.ts also writes, or
// ~/.claude.json of the session user when that is not set) under the folder and its real path, before the seat starts. A file that is not
// JSON is left as it is and logged. trust() marks only a folder inside the seats folder, and leaves the rest of the file as it is.
// Both also deny AskUserQuestion: a Dev or reviewer does not ask the person about a reversible choice (relay/prompt-limit.ts
// answers a question nobody answers), and a one-way door is for a note or a stop, not a question.
// A reviewer's settings deny the Edit and Write tools everywhere. A Dev's settings deny Edit and Write in the
// main checkout of its repo and in every other checkout git lists for it (git worktree list), and deny Read of
// the main checkout's .env, so its own checkout is the one place it can write. The paths are read when the
// session starts, so a checkout made later is not covered until that Dev starts again. When git cannot list them, a line is logged naming the folder, and the Dev starts with no walls. A deny rule beats an
// allow rule, so when a Dev's own checkout is inside the main one (a legacy .worktrees folder), the main
// checkout is not denied as a whole and only the other checkouts and the .env are.
// Both also deny Read, Edit and Write of the acceptance folder in the state folder (relay/acceptance.ts), where the
// person's hidden scenarios are kept, so the session that builds a change cannot read what will check it. The same rules cover sessions.json and deliveries.json (the delivery queue keeps the runner's typed brief there until its first turn ends).
// The acceptance runner (relay/acceptance-run.ts) has the same wall as the manager and the security officer, and is denied the
// acceptance folder too, so it holds its own scenario in its brief and cannot read the others.
// Bash gets past all of these rules (cat > file, sed -i, git checkout), so they stop a mistake, not a session
// that means to get round them.
import fs from 'fs';
import os from 'os';
import { execFileSync } from 'child_process';
import path from 'path';
import * as state from './state.ts';
import * as sessionUser from './session-user.ts';
import * as acceptance from './acceptance.ts';
import * as files from './store.ts';

const ROOT = path.join(import.meta.dirname, '..');
const ROLES = ['manager', 'security', 'lead'];
const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } };

const seatsDir = () => path.join(state.dir(), 'seats');

function configFile() {
  const e = process.env;
  if (e.CLAUDE_CONFIG_DIR) return path.join(e.CLAUDE_CONFIG_DIR, '.claude.json');
  return path.join(sessionUser.on() ? e.ROOM_SESSION_HOME || '/home/' + e.ROOM_SESSION_USER : e.HOME || os.homedir(), '.claude.json');
}

function trust(folder) {
  const rel = path.relative(real(seatsDir()), real(folder));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const file = configFile();
  let config: any = {};
  if (fs.existsSync(file)) {
    try { config = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { config = null; }
    if (!files.isRecord(config)) throw new Error(file + ' is not readable JSON, so it is left as it is');
  }
  const projects = files.isRecord(config.projects) ? config.projects : {};
  const keys = variants(folder);
  if (keys.every((k) => projects[k] && projects[k].hasTrustDialogAccepted === true)) return true;
  config.projects = Object.assign({}, projects);
  for (const k of keys) config.projects[k] = Object.assign({}, projects[k], { hasTrustDialogAccepted: true });
  files.save(file, config);
  sessionUser.own(file);
  return true;
}

function dirOf(role) {
  const dir = path.join(seatsDir(), role);
  fs.mkdirSync(dir, { recursive: true });
  sessionUser.own(path.dirname(dir));
  sessionUser.own(dir);
  try { trust(dir); } catch (e) { console.error('Could not mark ' + dir + ' trusted, so its session may wait on the trust prompt: ' + (e.message || e)); }
  return dir;
}
const rule = (tool, p) => tool + '(/' + p.replace(/\\/g, '/') + ')';
const variants = (p) => [...new Set([path.resolve(p), real(p)])];
const inside = (base, p) => { const rel = path.relative(base, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
function checkoutsOf(cwd) {
  try {
    const out = execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
    return out.split('\n\n').filter((b) => !/^prunable\b/m.test(b)).map((b) => /^worktree (.+)$/m.exec(b)).filter((m) => m && fs.existsSync(m[1])).map((m) => m[1]);
  } catch (e) {
    console.error('Could not list the checkouts of ' + cwd + ' (git worktree list), so the Dev that starts there has no walls around the other checkouts: ' + (e.message || e).toString().split('\n')[0]);
    return [];
  }
}
function devDeny(cwd) {
  const all = checkoutsOf(cwd);
  if (!all.length) return [];
  const [main, ...rest] = all;
  const own = real(cwd);
  const others = rest.filter((c) => !inside(real(c), own) && !inside(own, real(c)));
  const rules = [];
  for (const c of others) for (const v of variants(c)) rules.push(rule('Edit', v + '/**'), rule('Write', v + '/**'));
  for (const v of variants(main)) {
    if (!inside(real(main), own)) rules.push(rule('Edit', v + '/**'), rule('Write', v + '/**'));
    rules.push(rule('Read', v + '/.env'));
  }
  return rules;
}
const QUEUED = [['sessions.json', 'RELAY_SESSIONS_FILE'], ['deliveries.json', 'RELAY_DELIVERIES_FILE']];
const queued = () => [...new Set(QUEUED.flatMap(([name, variable]) => variants(state.file(name, variable))))];
const hidden = () => [...acceptance.denied().map((d) => d + '/**'), ...queued()].flatMap((d) => ['Read', 'Edit', 'Write'].map((tool) => rule(tool, d)));
const ASK = 'AskUserQuestion';
function deny(role, cwd?) {
  if (role === 'reviewer') return ['Edit', 'Write', ASK, ...hidden()];
  if (role === 'dev') return [...(cwd ? devDeny(cwd) : []), ASK, ...hidden()];
  if (!ROLES.includes(role) && role !== 'acceptance') return [];
  const walls = variants(ROOT).flatMap((r) => [rule('Edit', r + '/**'), rule('Write', r + '/**')]);
  return role === 'acceptance' ? [...walls, ASK, ...hidden()] : walls;
}

function outside(role, cwd) {
  const here = real(cwd), root = real(ROOT);
  return here === root || here.startsWith(root + path.sep) ? dirOf(role) : cwd;
}

export { dirOf, trust, deny, outside, ROOT, ROLES };
