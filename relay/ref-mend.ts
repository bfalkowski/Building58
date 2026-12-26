// Mending: a copy of a ref, such as refs/stash 2, that iCloud or Finder made in a synced folder makes git fail with
// bad object. mending runs a git command, and when it fails on such a copy, takes the file away and runs it again.
// Review fetches (relay/checkouts.ts) and the base fetch when a task starts (relay/tasks.ts) both use it.
// It also holds batchSsh, which makes a command that asks a remote (a fetch, a push check) run ssh in batch mode.
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

function git(cwd, args, options?): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', args, Object.assign({ cwd, timeout: 30000 }, options), (err, stdout, stderr) => {
      if (err) reject(Object.assign(new Error(String(stderr || err.message).trim()), { git: true, code: err.code })); else resolve(String(stdout).trim());
    });
  });
}
const COPY = / \d+$/, BAD_REF = /bad object (refs\/[^\n]+?)\s*$/m, MENDS = 5;
async function refFile(top, ref) {
  const common = path.resolve(top, await git(top, ['rev-parse', '--git-common-dir']));
  const file = path.resolve(common, ref);
  return file.startsWith(path.join(common, 'refs') + path.sep) ? file : null;
}
const HASH = /^[0-9a-f]{40}([0-9a-f]{24})?$/, RESCUED = 'refs/office/rescued/';
const reachedElsewhere = (top, held) => git(top, ['for-each-ref', '--contains', held, '--format=%(refname)'])
  .then((out) => out.split('\n').some((r) => r && !/\s/.test(r) && !r.startsWith('refs/office/review/')), () => false);
async function rescue(top, ref, held) {
  const name = RESCUED + ref.slice('refs/'.length).replace(/\s+/g, '-');
  for (const to of [name, name + '-' + held.slice(0, 7)]) {
    if (await git(top, ['update-ref', to, held, '']).then(() => true, () => false)) return to;
  }
  return null;
}
async function mendCopy(top, message, log, rescued) {
  const ref = (String(message).match(BAD_REF) || [])[1];
  if (!ref || !COPY.test(ref)) return false;
  const file = await refFile(top, ref);
  const held: any = file && (() => { try { return fs.lstatSync(file).isFile() && fs.readFileSync(file, 'utf8').trim(); } catch (e) { return null; } })();
  if (held === null || held === false || !file) return false;
  const why = 'a copy of a ref that iCloud or Finder made, since git cannot read a ref with a space in its name';
  if (!HASH.test(held)) {
    if (held && !held.startsWith('ref: ')) return false;
    fs.unlinkSync(file);
    log('Removed ' + file + ', ' + why + '. It held ' + (held || 'nothing') + ', no commit of its own.');
    return true;
  }
  const missing = await git(top, ['cat-file', '-e', held]).then(() => false, () => true);
  if (missing || await reachedElsewhere(top, held)) {
    fs.unlinkSync(file);
    log('Removed ' + file + ', ' + why + '. It held ' + held + (missing ? ', which this repo does not have.' : ', which another ref already reaches.'));
    return true;
  }
  const to = await rescue(top, ref, held);
  if (!to) return false;
  fs.unlinkSync(file);
  rescued.push(file + ' to ' + to);
  log('Moved ' + file + ', ' + why + ', to ' + to + '. It held ' + held + ', which no other ref reaches, so the commit is kept there.');
  return true;
}
async function named(top, e, rescued) {
  const ref = (String(e.message).match(BAD_REF) || [])[1], file = ref && await refFile(top, ref).catch(() => null);
  if (file) e.message += ' The broken ref is the file ' + file + '. Remove it if nothing needs it, then press Get a review.';
  if (rescued.length) e.message += ' The relay moved ' + rescued.join(', ') + ', so their commits are kept.';
  return e;
}
async function mending(top, args, opts, log) {
  const rescued: any[] = [];
  for (let left = MENDS; ; left--) {
    try { return await git(top, args, opts); } catch (e) {
      if (!(left > 0 && await mendCopy(top, e.message, log, rescued).catch(() => false))) throw await named(top, e, rescued);
    }
  }
}

async function batchSsh(cwd, base) {
  const env = Object.assign({}, base, { GIT_TERMINAL_PROMPT: '0' });
  const chosen = env.GIT_SSH_COMMAND || env.GIT_SSH || await git(cwd, ['config', 'core.sshCommand']).catch(() => '');
  if (!chosen) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  return env;
}
export { mending, git, batchSsh };
