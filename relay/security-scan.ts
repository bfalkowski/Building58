#!/usr/bin/env bun
// The weekly security scan's two checks that no other tool does here (.github/workflows/security.yml, ticket 1453).
// The secret scan of the files and the history is .githooks/check-secrets.js (--all, --history).
//
//   bun relay/security-scan.ts workflows [folder]   checks each .yml in .github/workflows, or in the folder
//   bun relay/security-scan.ts image [Dockerfile]   checks how old the base image pin is
//
// A finding is printed as file: what, and the exit code is 1. Exit 0 means no finding. A check that could not run,
// such as a registry that did not answer, is a finding too, so a check that did not look never passes.
// workflows finds, in each workflow file:
// - a step that uses an action not pinned to a full 40 character commit, and a job that calls a reusable workflow
//   the same way. A local ./ action, and a docker:// image pinned by sha256, pass;
// - a job with no permissions, when the file has no permissions at the top either, and permissions: write-all;
// - ${{ }} in a run: step that holds text a person outside the repo can write: the title, body, label, branch name or
//   commit message of a pull request, an issue, a comment or a review, or the head ref. Put it in env: and read it as
//   a shell variable instead.
// image finds a FROM in the Dockerfile that is not pinned by digest, and a pin whose image is more than MAX_DAYS old.
// The age is the newest org.opencontainers.image.created in the pinned digest's index on Docker Hub, since an image
// that is not rebuilt gets no Debian security update.
import fs from 'fs';
import path from 'path';

export const MAX_DAYS = 60;
const COMMIT = /^[^@\s]+@[0-9a-f]{40}$/;
const DIGEST = /^docker:\/\/\S+@sha256:[0-9a-f]{64}$/;
const OUTSIDE = /^github\.(event\.(issue|pull_request|comment|review|review_comment|discussion|pages|head_commit|commits|workflow_run)\b|head_ref\b)/;
const FIELD = /\b(title|body|label|name|email|message|ref|head_ref|default_branch|display_title|head_branch)\b/;

type Node = Record<string, any>;

function untrusted(run: string): string[] {
  const out: string[] = [];
  for (const m of run.matchAll(/\$\{\{([\s\S]*?)\}\}/g)) {
    for (const ref of m[1].matchAll(/\bgithub\.[\w.[\]*'-]+/g)) {
      const r = ref[0];
      if (OUTSIDE.test(r) && (r === 'github.head_ref' || FIELD.test(r))) out.push(r);
    }
  }
  return out;
}

export function checkWorkflow(file: string, text: string): string[] {
  const found: string[] = [];
  let doc: Node;
  try { doc = (globalThis as any).Bun.YAML.parse(text) || {}; } catch (e) { return [file + ': could not read the file as YAML']; }
  const jobs: Node = doc.jobs && typeof doc.jobs === 'object' ? doc.jobs : {};
  const top = doc.permissions !== undefined;
  if (doc.permissions === 'write-all') found.push(file + ': permissions: write-all at the top');
  for (const [id, job] of Object.entries<Node>(jobs)) {
    const at = file + ' job ' + id;
    if (!top && job.permissions === undefined) found.push(at + ': no permissions, so it gets the repository default');
    if (job.permissions === 'write-all') found.push(at + ': permissions: write-all');
    if (typeof job.uses === 'string' && !job.uses.startsWith('./') && !COMMIT.test(job.uses)) found.push(at + ': ' + job.uses + ' is not pinned to a commit');
    for (const [n, step] of (Array.isArray(job.steps) ? job.steps : []).entries()) {
      const name = at + ' step ' + (n + 1) + (step.name ? ' (' + String(step.name).replace(/\s+/g, ' ').slice(0, 60) + ')' : '');
      if (typeof step.uses === 'string' && !step.uses.startsWith('./') && !COMMIT.test(step.uses) && !DIGEST.test(step.uses)) found.push(name + ': ' + step.uses + ' is not pinned to a commit');
      if (typeof step.run === 'string') for (const r of untrusted(step.run)) found.push(name + ': ' + r + ' is text from outside, used in run:');
    }
  }
  return found;
}

export function checkWorkflows(dir: string): string[] {
  const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
  if (!files.length) return [dir + ': no workflow files found'];
  return files.flatMap((f) => checkWorkflow(path.join(dir, f), fs.readFileSync(path.join(dir, f), 'utf8')));
}

export function pins(dockerfile: string): { image: string; digest: string | null }[] {
  const out: { image: string; digest: string | null }[] = [];
  const stages = new Set<string>();
  for (const line of dockerfile.split('\n')) {
    const m = /^\s*FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
    if (!m) continue;
    if (m[1] !== 'scratch' && !stages.has(m[1].toLowerCase())) {
      const [ref, digest] = m[1].split('@');
      out.push({ image: ref, digest: digest || null });
    }
    if (m[2]) stages.add(m[2].toLowerCase());
  }
  return out;
}

interface Answer { status: number; json: () => Promise<any> }
type Get = typeof fetchGet;

async function created(image: string, digest: string, get: Get): Promise<string> {
  const parts = image.split('/');
  if (parts.length > 1 && /[.:]/.test(parts[0])) throw new Error('only Docker Hub images can be checked, not ' + parts[0]);
  const repo = (parts.length === 1 ? 'library/' + parts[0] : parts.join('/')).split(':')[0];
  const auth = await get('https://auth.docker.io/token?service=registry.docker.io&scope=repository:' + repo + ':pull');
  if (auth.status !== 200) throw new Error('Docker Hub gave no token (' + auth.status + ')');
  const token = (await auth.json()).token;
  const res = await get('https://registry-1.docker.io/v2/' + repo + '/manifests/' + digest, {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json'
  });
  if (res.status !== 200) throw new Error('Docker Hub does not know ' + digest + ' (' + res.status + ')');
  const index = await res.json();
  const dates = (index.manifests || []).map((m: Node) => m.annotations?.['org.opencontainers.image.created']).filter(Boolean);
  if (!dates.length) throw new Error('the pinned index has no org.opencontainers.image.created');
  return dates.sort().pop();
}

export async function checkImage(dockerfile: string, get: Get, now: Date, file = 'Dockerfile'): Promise<string[]> {
  const found: string[] = [];
  const all = pins(dockerfile);
  if (!all.length) return [file + ': no FROM line found'];
  for (const p of all) {
    if (!p.digest) { found.push(file + ': ' + p.image + ' is not pinned by digest'); continue; }
    try {
      const days = Math.floor((now.getTime() - new Date(await created(p.image, p.digest, get)).getTime()) / 86400000);
      if (Number.isNaN(days)) found.push(file + ': ' + p.image + ' pin has a created date that is not a date');
      else if (days > MAX_DAYS) found.push(file + ': ' + p.image + ' pin was built ' + days + ' days ago, more than ' + MAX_DAYS + ': move the pin (see the Dockerfile header) so it gets the Debian security updates');
      else console.log(file + ': ' + p.image + ' pin was built ' + days + ' days ago, within ' + MAX_DAYS + '.');
    } catch (e) { found.push(file + ': could not check the age of ' + p.image + ': ' + (e as Error).message); }
  }
  return found;
}

function fetchGet(url: string, headers?: Record<string, string>): Promise<Answer> { return fetch(url, { headers, signal: AbortSignal.timeout(30000) }); }

async function main() {
  const [what, arg] = process.argv.slice(2);
  let found: string[];
  if (what === 'workflows') found = checkWorkflows(arg || '.github/workflows');
  else if (what === 'image') found = await checkImage(fs.readFileSync(arg || 'Dockerfile', 'utf8'), fetchGet, new Date(), arg || 'Dockerfile');
  else { console.error('Use: bun relay/security-scan.ts workflows [folder] | image [Dockerfile]'); process.exit(2); }
  if (found.length) {
    console.error('Security scan (' + what + '): ' + found.length + ' finding' + (found.length === 1 ? '' : 's') + ':\n');
    for (const f of found) console.error('  ' + f);
    process.exit(1);
  }
  console.log('Security scan (' + what + '): no findings.');
}

if (import.meta.main) main().catch((e) => { console.error('Security scan: ' + e.message); process.exit(1); });
