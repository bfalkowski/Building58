// Dead module check (ticket 1374). CLAUDE.md says no dead code: every module of relay/ and office/ must be reachable from an
// entry point. A module is a .ts, .js or .mts file under relay/, office/ or shared/, outside relay/test/ and not a .d.ts.
// An entry point is any file that is not a module and not a test: package.json, the workflows, the git hooks, docker/, deploy/,
// the Dockerfile, compose.yaml, setup.sh, index.html, the .html pages, world.json and plugins.json. A file mentions a
// module when it holds a path-like word (one with a slash or a module extension; a bare word like clean does not count) that names it: "./NAME.ts", "NAME.ts", "relay/NAME", or "./NAME" with no extension, from the
// mentioning file's folder or from the repo root. A test never makes a module reachable, so a module only a test uses is dead.
// orphans(root) walks from the entry points and returns the modules of relay/ and office/ it never reaches, sorted. A module
// that is loaded by a name built at run time is not seen, so it goes in relay/module-reach-allowed.json with its reason.
// As a command: bun relay/module-reach.ts [--root <dir>] prints the dead modules, one a line, exit 1 when there are any.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const MODULE = /\.(ts|js|mts)$/;
const WORD = /[A-Za-z0-9_./@-]+/g;
const SKIP_DIRS = new Set(['node_modules', '.git', 'test', 'baked']);
const ENTRY_TOP = ['.github', '.githooks', 'docker', 'deploy'];
const ENTRY_FILES = ['package.json', 'Dockerfile', 'compose.yaml', 'setup.sh', 'index.html', 'world.json', 'plugins.json'];

function walk(root: string, dir: string, out: string[], skip: Set<string>) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(root, rel, out, skip);
    else out.push(rel);
  }
}

function isModule(rel: string) {
  return MODULE.test(rel) && !rel.endsWith('.d.ts');
}

function mentions(text: string, from: string, known: Set<string>) {
  const found = new Set<string>();
  const dir = path.posix.dirname(from);
  for (const word of text.match(WORD) || []) {
    if (!word.includes('/') && !MODULE.test(word)) continue;
    const bases = [path.posix.normalize(path.posix.join(dir, word)), path.posix.normalize(word)];
    for (const base of bases) {
      for (const candidate of [base, `${base}.ts`, `${base}.js`, `${base}.mts`]) {
        if (known.has(candidate)) found.add(candidate);
      }
    }
  }
  return found;
}

function orphans(root: string): string[] {
  const files: string[] = [];
  for (const top of ['relay', 'office', 'shared']) if (fs.existsSync(path.join(root, top))) walk(root, top, files, SKIP_DIRS);
  const modules = new Set(files.filter(isModule));
  const entries: string[] = ENTRY_FILES.filter((f) => fs.existsSync(path.join(root, f)));
  for (const top of ENTRY_TOP) if (fs.existsSync(path.join(root, top))) walk(root, top, entries, new Set(['node_modules']));
  for (const f of files) if (f.startsWith('office/') && f.endsWith('.html')) entries.push(f);
  const seen = new Set<string>();
  const queue: string[] = [];
  const visit = (from: string) => {
    for (const m of mentions(fs.readFileSync(path.join(root, from), 'utf8'), from, modules)) {
      if (!seen.has(m)) { seen.add(m); queue.push(m); }
    }
  };
  for (const e of entries) visit(e);
  while (queue.length) visit(queue.pop() as string);
  return [...modules].filter((m) => !seen.has(m) && !m.startsWith('shared/')).sort();
}

function allowed(root: string): Record<string, string> {
  const file = path.join(root, 'relay/module-reach-allowed.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

function dead(root: string): string[] {
  const ok = allowed(root);
  return orphans(root).filter((m) => !(m in ok));
}

export { orphans, dead, allowed };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--root');
  const list = dead(i > 0 ? path.resolve(process.argv[i + 1]) : path.resolve(import.meta.dirname, '..'));
  for (const m of list) console.log(m);
  process.exit(list.length ? 1 : 0);
}
