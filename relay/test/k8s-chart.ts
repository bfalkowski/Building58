// Helpers for k8s-chart.test.ts: read compose.yaml and the chart in deploy/k8s, and list each way the chart falls
// short of compose.yaml (ticket 1959). The chart is the same four parts as compose.yaml: room, egress, postgres, front.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const ROOT = path.join(import.meta.dirname, '..', '..');
export const CHART = path.join(ROOT, 'deploy', 'k8s');
const YAML = (globalThis as any).Bun.YAML;

export const readYaml = (file: string): any => YAML.parse(fs.readFileSync(file, 'utf8'));
export const compose = (): any => readYaml(path.join(ROOT, 'compose.yaml'));

export function helmBin(): string | null {
  const bin = process.env.HELM || 'helm';
  return spawnSync(bin, ['version', '--short'], { encoding: 'utf8' }).status === 0 ? bin : null;
}

export function helm(bin: string, args: string[]): { status: number | null; out: string; err: string } {
  const r = spawnSync(bin, args, { encoding: 'utf8', cwd: ROOT });
  return { status: r.status, out: r.stdout || '', err: r.stderr || '' };
}

export function render(bin: string, sets: string[] = []): any[] {
  const r = helm(bin, ['template', 'room', CHART, ...sets.flatMap((s) => ['--set', s])]);
  if (r.status !== 0) throw new Error('helm template failed: ' + r.err);
  return r.out.split(/^---$/m).map((d) => YAML.parse(d)).filter(Boolean);
}

const fallback = (s: any) => String(s).replace(/\$\{[A-Za-z_]+:-([^}]*)\}/g, '$1');
const GI = (s: string) => String(s).replace(/g$/i, 'Gi');
const same = (a: any[], b: any[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const seconds = (s: string) => Number(String(s).replace(/s$/, ''));

export function problems(c: any, docs: any[]): string[] {
  const out: string[] = [];
  const kind = (k: string, name: string) => docs.find((d) => d.kind === k && d.metadata.name === name);
  const claims = docs.filter((d) => d.kind === 'PersistentVolumeClaim').map((d) => d.metadata.name);
  for (const [name, svc] of Object.entries<any>(c.services)) {
    if ((svc.profiles || []).includes('tunnel')) continue;
    const dep = kind('Deployment', name);
    if (!dep) { out.push('service ' + name + ' has no Deployment'); continue; }
    if (!kind('Service', name) && (svc.ports || name !== 'front')) out.push('service ' + name + ' has no Service');
    const pod = dep.spec.template.spec;
    const ct = pod.containers.find((x: any) => x.name === name);
    if (!ct) { out.push(name + ': no container of that name'); continue; }
    const sc = ct.securityContext || {};
    if (!ct.image.startsWith(fallback(svc.image).replace(/:.*$/, '').replace(/@.*$/, ''))) out.push(name + ': image ' + ct.image + ' is not ' + svc.image);
    if (svc.image.includes('@sha256:') && !ct.image.endsWith(svc.image.slice(svc.image.indexOf('@')))) out.push(name + ': the image digest differs from compose.yaml');
    if ((svc.security_opt || []).includes('no-new-privileges:true') && sc.allowPrivilegeEscalation !== false) out.push(name + ': no-new-privileges is missing');
    if (!same(svc.cap_drop || [], sc.capabilities?.drop || [])) out.push(name + ': dropped capabilities differ');
    if (!same(svc.cap_add || [], sc.capabilities?.add || [])) out.push(name + ': added capabilities differ');
    if (svc.read_only && sc.readOnlyRootFilesystem !== true) out.push(name + ': the root is not read-only');
    if (svc.user === 'node' && !(sc.runAsUser === 1000 && sc.runAsNonRoot === true)) out.push(name + ': does not run as node (uid 1000)');
    if (svc.cpus && ct.resources?.limits?.cpu !== fallback(svc.cpus)) out.push(name + ': the CPU limit differs');
    if (svc.mem_limit && ct.resources?.limits?.memory !== GI(fallback(svc.mem_limit))) out.push(name + ': the memory limit differs');
    for (const t of svc.tmpfs || []) {
      const m = ct.volumeMounts.find((x: any) => x.mountPath === t);
      const v = m && pod.volumes.find((x: any) => x.name === m.name);
      if (!v?.emptyDir) out.push(name + ': ' + t + ' is not a scratch volume');
    }
    for (const spec of (svc.volumes || []).filter((v: string) => v.split(':')[0] in (c.volumes || {}))) {
      const [vol, to, mode] = spec.split(':');
      const m = ct.volumeMounts.find((x: any) => x.mountPath === to);
      const v = m && pod.volumes.find((x: any) => x.name === m.name);
      if (v?.persistentVolumeClaim?.claimName !== vol) out.push(name + ': ' + vol + ' is not mounted at ' + to);
      else if (!!m.readOnly !== (mode === 'ro')) out.push(name + ': ' + vol + ' differs in read-only');
    }
    const env: Record<string, any> = Object.fromEntries((ct.env || []).map((e: any) => [e.name, e]));
    const cm = kind('ConfigMap', 'building58-config')?.data || {};
    for (const [k, v] of Object.entries<any>(svc.environment || {})) {
      if (String(v).startsWith('${')) {
        if (!(k in cm) && !(k in env)) out.push(name + ': ' + k + ' is not set');
      } else if (name === 'room' && env[k]?.value !== String(v)) out.push(name + ': ' + k + ' differs from compose.yaml');
    }
    const hc = svc.healthcheck;
    if (hc) {
      const want = hc.test[0] === 'CMD-SHELL' ? ['sh', '-c', hc.test[1]] : hc.test.slice(1);
      const p = ct.readinessProbe;
      if (JSON.stringify(p?.exec?.command) !== JSON.stringify(want)) out.push(name + ': the health check command differs');
      else if (p.periodSeconds !== seconds(hc.interval) || p.timeoutSeconds !== seconds(hc.timeout) || p.failureThreshold !== hc.retries) out.push(name + ': the health check timing differs');
    }
  }
  for (const v of Object.keys(c.volumes)) if (!claims.includes(v)) out.push('volume ' + v + ' has no PersistentVolumeClaim');
  return out;
}

export function dockerfileHealth(): { command: string; interval: number; timeout: number; retries: number } {
  const text = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
  const m = text.match(/HEALTHCHECK --interval=(\d+)s --timeout=(\d+)s [^\n]*--retries=(\d+) \\\n\s+CMD bun -e "(.*)"\n/);
  if (!m) throw new Error('Dockerfile: no HEALTHCHECK found');
  return { interval: +m[1], timeout: +m[2], retries: +m[3], command: m[4] };
}
