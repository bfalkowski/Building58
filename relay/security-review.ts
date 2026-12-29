// The security officer's second review of a PR that changes the Dockerfile, compose.yaml or a workflow file
// (ticket 2119, part 1 of 2). It is a fixed list run on the PR's diff, so the same diff always gets the same answer.
// Autopilot calls it only while Let Autopilot merge a Dockerfile, compose or CI PR is on (relay/setup-rung.ts, part 2).
//
//   review(diff, { allowed }) -> { verdict: 'merge' | 'person', refusals: [{ rule, file, line, text }] }
//   gated(files)              -> the files in the list that this review covers (Dockerfile, compose.yaml, .github/workflows)
//   locked(files)             -> the files no review covers: CLAUDE.md, the constitution and the lint rules
//
// diff is a unified diff, as `git diff` or `gh pr diff` prints it. allowed is the list of files the ticket names (or
// null when it is not known); a file in the diff outside it is a refusal, and so is a null list when the diff touches
// a file outside the three kinds above. The verdict is merge only when the list finds nothing, the diff covers at
// least one gated file, and no locked file is in it. A diff that cannot be read gives person.
//
// The list refuses a diff that, on an added line:
//   permission  adds or widens a permission (a permissions key, in a block or named like a scope, above the level the removed lines had, write-all,
//               privileged, cap_add, USER root, the docker socket, host networking)
//   target      uses pull_request_target
//   secret      adds a secret or a new use of one (secrets., secrets: inherit, a secret mount, a variable named like a key)
//   deploy      adds a deploy or release step (deploy, release, publish, an environment, docker push)
//   merge       changes who can merge (CODEOWNERS, rulesets, gh pr merge, auto-merge, a bypass list)
//   download    downloads a tool with no pinned version and checksum (an action not pinned to a 40 character commit,
//               a curl, wget, ADD or install with no version, or with no checksum in the same file's added lines)
//   scope       changes a file outside the ticket
// Removed lines never refuse: taking a permission away is safe.
import { oneLine } from './clean.ts';

const GATED = [/^Dockerfile$/, /^compose\.ya?ml$/, /^\.github\/workflows\/[^/]+\.ya?ml$/];
const LOCKED = ['CLAUDE.md', 'docs/constitution.md', 'eslint.config.js', 'eslint-local.js'];
const LEVEL = { none: 0, read: 1, write: 2 };

const SECRET = /\bsecrets\.|secrets:\s*inherit|^\s*secrets:|--secret\b|\/run\/secrets|^\s*(ENV|ARG)\s+\S*(SECRET|TOKEN|PASSWORD|API_?KEY|PRIVATE_?KEY)/i;
const DEPLOY = /\b(deploy|deployment|deployments|release|releases|publish)\b|^\s*environment:|\bdocker\s+push\b|\bpush:\s*true\b/i;
const MERGE = /\bgh\s+pr\s+merge\b|auto-?merge|merge-method|pulls\.merge|required_pull_request_reviews|\bbypass|\bruleset|branch.protection|\bcodeowners\b/i;
const DOWNLOAD = /\b(curl|wget)\b|^\s*ADD\s+https?:|\b(npm|pnpm|yarn|bun)\s+(i|install|add)\s+(-g|--global)\b|\bpip3?\s+install\b|\bgo\s+install\b|\bcargo\s+install\b|\bgem\s+install\b|\bapt(-get)?\s+install\b|\bcurl\b.*\|\s*(ba)?sh/i;
const PIN = /@\d+\.\d+|==\d+\.\d+|=\d+\.\d+|\bv?\d+\.\d+\.\d+/;
const SUM = /sha256sum|sha512sum|shasum|--checksum|--hash\b|sha256:|\bgpg\b|\bcosign\b/i;
const COMMIT = /@[0-9a-f]{40}\b/;
const SCOPES = /^(actions|attestations|checks|contents|deployments|discussions|id-token|issues|models|packages|pages|pull-requests|repository-projects|security-events|statuses)$/;
const PERM_KEY = /^(\s*)([\w-]+):\s*(none|read|write)\s*(#.*)?$/;

type Refusal = { rule: string; file: string; line: number; text: string };
type Added = { n: number; text: string; context: string[]; removed: Map<string, number> };

const nameOf = (p) => String(p || '').replace(/^[ab]\//, '');
const gated = (files) => [...new Set((files || []).filter((f) => GATED.some((g) => g.test(String(f)))))];
const locked = (files) => [...new Set((files || []).filter((f) => LOCKED.includes(String(f))))];
const isCodeowners = (f) => /^\.github\/CODEOWNERS$/.test(f) || /^\.github\/rulesets?\//.test(f);

function split(diff) {
  const files: { file: string; added: Added[]; all: string[] }[] = [];
  let cur = null, n = 0, inPerms = -1, removed = new Map<string, number>();
  for (const raw of String(diff || '').split('\n')) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
    if (head) { cur = { file: head[2], added: [], all: [] }; files.push(cur); inPerms = -1; removed = new Map(); continue; }
    if (!cur) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) { n = Number(hunk[1]); inPerms = -1; removed = new Map(); continue; }
    if (/^(\+\+\+|---|index |new file|deleted file|similarity|rename|old mode|new mode)/.test(raw)) continue;
    const sign = raw[0], text = raw.slice(1);
    if (sign === '-') {
      const m = PERM_KEY.exec(text);
      if (m) removed.set(m[2], Math.max(removed.get(m[2]) ?? 0, LEVEL[m[3]]));
      continue;
    }
    if (sign !== '+' && sign !== ' ') continue;
    cur.all.push(text);
    const indent = /^\s*/.exec(text)[0].length;
    if (/^\s*permissions:\s*$/.test(text)) inPerms = indent;
    else if (inPerms >= 0 && text.trim() && indent <= inPerms) inPerms = -1;
    if (sign === '+') cur.added.push({ n, text, context: inPerms >= 0 ? ['perms'] : [], removed: new Map(removed) });
    n++;
  }
  return files;
}

function permission(a: Added) {
  const t = a.text;
  if (/^\s*permissions:\s*(write-all|\{.*write.*\})/.test(t)) return true;
  if (/^\s*permissions:\s*read-all/.test(t)) return false;
  const m = PERM_KEY.exec(t);
  if (m && (a.context.includes('perms') || SCOPES.test(m[2]))) return LEVEL[m[3]] > (a.removed.get(m[2]) ?? 0);
  if (/^\s*permissions:\s*$/.test(t)) return false;
  if (/(^|\s)privileged:\s*true\b|^\s*cap_add:|--privileged|--cap-add|^\s*USER\s+(root|0)\b|docker\.sock|network_mode:\s*host|--network[ =]host|pid:\s*host/.test(t)) return true;
  return false;
}

function download(a: Added, sum: boolean) {
  const t = a.text;
  if (/^\s*-?\s*uses:\s*\S/.test(t)) {
    const ref = /uses:\s*(\S+)/.exec(t)[1];
    if (/^\.\//.test(ref)) return false;
    if (/^docker:\/\/\S+@sha256:[0-9a-f]{64}$/.test(ref)) return false;
    return !COMMIT.test(ref);
  }
  if (/^\s*FROM\s/i.test(t)) return !/@sha256:[0-9a-f]{64}/.test(t);
  if (!DOWNLOAD.test(t)) return false;
  return !PIN.test(t) || !sum;
}

function review(diff, opts: { allowed?: string[] | null } = {}) {
  const files = split(diff);
  const refusals: Refusal[] = [];
  const allowed = Array.isArray(opts.allowed) ? opts.allowed.map(String) : null;
  const refuse = (rule, file, line, text) => refusals.push({ rule, file, line, text: oneLine(text.trim(), 120) });
  if (!files.length) return { verdict: 'person', refusals: [{ rule: 'unreadable', file: '', line: 0, text: 'The diff holds no file.' }] };
  const names = files.map((f) => nameOf(f.file));
  for (const f of locked(names)) refuse('locked', f, 0, f + ' is only a person\'s to merge.');
  if (!gated(names).length) refuse('scope', names[0], 0, 'The diff changes no Dockerfile, compose.yaml or workflow file.');
  for (const f of files) {
    const file = nameOf(f.file);
    if (LOCKED.includes(file)) continue;
    if (isCodeowners(file)) refuse('merge', file, 0, file + ' decides who can merge.');
    if (allowed ? !allowed.includes(file) : !GATED.some((g) => g.test(file))) refuse('scope', file, 0, file + (allowed ? ' is not a file the ticket names.' : ' is outside the files this review covers, and the ticket\'s files are not known.'));
    const sum = SUM.test(f.added.map((a) => a.text).join('\n'));
    for (const a of f.added) {
      const t = a.text;
      if (/^\s*#/.test(t)) continue;
      if (permission(a)) refuse('permission', file, a.n, t);
      if (/pull_request_target/.test(t)) refuse('target', file, a.n, t);
      if (SECRET.test(t)) refuse('secret', file, a.n, t);
      if (DEPLOY.test(t)) refuse('deploy', file, a.n, t);
      if (MERGE.test(t)) refuse('merge', file, a.n, t);
      if (download(a, sum)) refuse('download', file, a.n, t);
    }
  }
  return { verdict: refusals.length ? 'person' : 'merge', refusals };
}

export { review, gated, locked, GATED, LOCKED };
