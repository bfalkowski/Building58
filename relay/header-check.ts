// Header or test check of a pull request (ticket 1374). CLAUDE.md says: when behavior changes, change its tests and the
// header block at the top of its file in the same pull request. This checks that a changed product file did one or the other.
// A product file is a .ts, .js or .mts file under relay/, office/ or shared/, outside relay/test/, relay/evals/ and
// office/baked/, and not a .d.ts. The header block is the run of // lines (or one /* */ block) at the top of the file, after
// a #! line, blank lines inside it included. A changed product file passes when one of these holds:
//   its header block differs between the base and the head (a new file with a header passes this way),
//   a test file the pull request adds or changes, under relay/test/, names it: "./NAME", "../NAME.ts" or "relay/NAME" in a string,
//   the change leaves the code as it was: the file with its comment lines and blank lines removed is the same on both sides
//   (a rename, a comment, a space), or the file is deleted,
//   a commit of the pull request has a line "header: none, because <reason>": the exception list, one reason for the whole
//   change, for a change that does not change behavior and has no header to change (a type fix, a lint fix). A line with
//   no reason after "because" does not count. What the header says is not checked.
// problems(changes, sides, messages) is the pure part: changes is the list of {status, from, to} that git diff --name-status
// gives, sides is {base, head}, each with get(path) for the file's text on that side (undefined when it is not there), messages
// the commit messages, and it returns one {file, why} per file that fails. As a command: bun relay/header-check.ts --base <ref> [--head <ref>] prints each failing
// file and exits 1, 0 when all pass, 2 for a git error. relay/test/header-check.test.ts runs it on the branch in the test suite,
// against the merge base with origin/main, so a pull request that fails it fails CI; on main the diff is empty.
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

type Change = { status: string; from: string; to: string };

type Side = Pick<Map<string, string>, 'get'>;
type Sides = { base: Side; head: Side };

const CODE = /\.(ts|js|mts)$/;
const NOT_PRODUCT = /^(relay\/test\/|relay\/evals\/|office\/baked\/)/;
const REASON = /^header:\s*none,\s*because\s+\S/im;

function isProduct(file: string) {
  return /^(relay|office|shared)\//.test(file) && CODE.test(file) && !file.endsWith('.d.ts') && !NOT_PRODUCT.test(file);
}

function isTest(file: string) {
  return /^relay\/test\/.+\.(ts|js|mts)$/.test(file);
}

function headerOf(text: string | null) {
  if (text === null) return '';
  const lines = text.split('\n');
  let i = lines[0] && lines[0].startsWith('#!') ? 1 : 0;
  const head: string[] = [];
  if (lines[i] && lines[i].trimStart().startsWith('/*')) {
    for (; i < lines.length; i++) {
      head.push(lines[i]);
      if (lines[i].includes('*/')) break;
    }
    return head.join('\n');
  }
  for (; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('//')) head.push(lines[i]); else break;
  }
  return head.join('\n').trim();
}

function codeOf(text: string | null) {
  if (text === null) return '';
  return text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '' && !l.trim().startsWith('//')).join('\n');
}

function names(test: string, file: string) {
  const base = path.posix.basename(file).replace(/\.(ts|js|mts)$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`[/'"\`]${base}(\\.(ts|js|mts))?['"\`]`).test(test);
}

function hasReason(messages: string) {
  return REASON.test(messages);
}

function problems(changes: Change[], sides: Sides, messages = ''): { file: string; why: string }[] {
  if (hasReason(messages)) return [];
  const tests = changes.filter((c) => c.status !== 'D' && isTest(c.to)).map((c) => sides.head.get(c.to) || '');
  const out: { file: string; why: string }[] = [];
  for (const c of changes) {
    if (c.status === 'D' || !isProduct(c.to)) continue;
    const before = c.status === 'A' ? null : sides.base.get(c.from) ?? null;
    const after = sides.head.get(c.to) ?? null;
    if (headerOf(before) !== headerOf(after)) continue;
    if (codeOf(before) === codeOf(after)) continue;
    if (tests.some((t) => names(t, c.to))) continue;
    out.push({ file: c.to, why: 'changed with no change to its header block and no changed test that names it' });
  }
  return out;
}

function parseChanges(nameStatus: string): Change[] {
  const parts = nameStatus.split('\0');
  const out: Change[] = [];
  for (let i = 0; i < parts.length && parts[i]; ) {
    const status = parts[i][0];
    if (status === 'R' || status === 'C') { out.push({ status, from: parts[i + 1], to: parts[i + 2] }); i += 3; } else { out.push({ status, from: parts[i + 1], to: parts[i + 1] }); i += 2; }
  }
  return out;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function check(cwd: string, base: string, head = 'HEAD') {
  const changes = parseChanges(git(cwd, 'diff', '--name-status', '-z', '-M', `${base}...${head}`));
  const messages = git(cwd, 'log', '--format=%B', `${base}..${head}`);
  const at = (ref: string): Side => ({ get: (file) => { try { return git(cwd, 'show', `${ref}:${file}`); } catch { return undefined; } } });
  return problems(changes, { base: at(base), head: at(head) }, messages);
}

export { problems, headerOf, isProduct, check };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
  const base = arg('--base');
  if (!base) { console.error('usage: bun relay/header-check.ts --base <ref> [--head <ref>]'); process.exit(2); }
  let list: { file: string; why: string }[];
  try { list = check(path.resolve(import.meta.dirname, '..'), base, arg('--head') || 'HEAD'); } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
  for (const p of list) console.log(`${p.file}: ${p.why}`);
  process.exit(list.length ? 1 : 0);
}
