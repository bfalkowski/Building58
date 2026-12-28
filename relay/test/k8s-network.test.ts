// The chart's NetworkPolicies give the boundary of compose.yaml's `inside` network (ticket 1960): the room and Postgres
// have no way out, the room reaches only egress, Postgres and DNS, and only the egress proxy reaches the internet.
// The rules are read from helm template (skipped, with a message, where helm is not installed). The live test runs
// only with K8S_LIVE=1, kubectl, and a release named by K8S_NAMESPACE in a cluster whose network layer enforces
// NetworkPolicy (docs/kubernetes.md): it needs that cluster, so it is not run in CI.
import test from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { helmBin, render } from './k8s-chart.ts';

const bin = helmBin();
const needHelm = bin ? {} : { skip: 'helm is not installed: set HELM or install it to run this test' };
const policies = (sets: string[] = []) => Object.fromEntries(render(bin!, sets).filter((d) => d.kind === 'NetworkPolicy').map((d) => [d.metadata.name, d.spec]));
const targets = (rules: any[]) => rules.flatMap((r) => r.to || r.from || [{ all: true }]);
const components = (rules: any[]) => targets(rules).map((t: any) => t.podSelector?.matchLabels?.['app.kubernetes.io/component'] ?? (t.ipBlock ? 'ip:' + t.ipBlock.cidr : t.namespaceSelector ? 'ns' : 'all'));

test('the room and Postgres have no way out, and the room reaches only egress, Postgres and DNS', needHelm, () => {
  const p = policies();
  assert.deepStrictEqual(components(p.room.egress).sort(), ['egress', 'ns', 'postgres']);
  assert.deepStrictEqual(p.postgres.egress ?? [], [], 'Postgres: Egress is a policy type with no rule, so nothing leaves');
  assert.ok(p.postgres.policyTypes.includes('Egress') && p.room.policyTypes.includes('Egress'));
  assert.ok(!targets(p.room.egress).some((t: any) => t.ipBlock || t.all), 'the room has no address and no open rule');
});

test('only the room reaches Postgres and the egress proxy, only the front reaches the room, and no rule names another namespace for ingress', needHelm, () => {
  const p = policies();
  assert.deepStrictEqual(components(p.postgres.ingress), ['room']);
  assert.deepStrictEqual(components(p.egress.ingress), ['room']);
  assert.deepStrictEqual(components(p.room.ingress), ['front']);
  for (const n of ['room', 'postgres', 'egress']) assert.ok(!targets(p[n].ingress).some((t: any) => t.namespaceSelector || t.ipBlock), n + ': a pod of another namespace is not let in');
});

test('only the egress proxy reaches the internet, and not the cluster\'s own addresses', needHelm, () => {
  const p = policies();
  const ip = p.egress.egress.flatMap((r: any) => r.to || []).find((t: any) => t.ipBlock).ipBlock;
  assert.strictEqual(ip.cidr, '0.0.0.0/0');
  for (const c of ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']) assert.ok(ip.except.includes(c), c + ' is refused');
  for (const n of ['room', 'postgres', 'front']) assert.ok(!p[n].egress?.some((r: any) => (r.to || []).some((t: any) => t.ipBlock)), n + ' has no address rule');
  assert.ok(!p.egress.egress.some((r: any) => Object.keys(r).length === 0), 'no open rule');
  assert.deepStrictEqual(policies(['networkPolicy.insideCidrs={10.1.0.0/16}']).egress.egress[0].to[0].ipBlock.except, ['10.1.0.0/16']);
});

test('with postgres.enabled=false the room has no rule for Postgres', needHelm, () => {
  const p = policies(['postgres.enabled=false']);
  assert.ok(!p.postgres);
  assert.deepStrictEqual(components(p.room.egress).sort(), ['egress', 'ns']);
});

const live = process.env.K8S_LIVE === '1' && spawnSync('kubectl', ['version', '--client'], { encoding: 'utf8' }).status === 0;
const ns = process.env.K8S_NAMESPACE || 'myroom';
const said = (r: any) => ` (status ${r.status}: ${String(r.stdout).trim()} ${String(r.stderr).trim()})`;
const kube = (args: string[]) => spawnSync('kubectl', args, { encoding: 'utf8', timeout: 120000 });
const tcp = (host: string, port: number, tries: number) => `bun -e "let n=0;const t=()=>{let d=0;const s=require('net').connect({host:'${host}',port:${port},timeout:4000});s.on('connect',()=>{console.log('open');process.exit(0)});const f=(c)=>{if(d++)return;s.destroy();if(++n<${tries})setTimeout(t,1000);else{console.log('closed '+c);process.exit(3)}};s.on('timeout',()=>f('timeout'));s.on('error',(e)=>f(e.code))};t()"`;

test('live: the room fails straight out and succeeds through the egress proxy, and another namespace cannot reach the room or Postgres', { skip: live ? false : 'set K8S_LIVE=1 with kubectl and a cluster that enforces NetworkPolicy (docs/kubernetes.md)' }, () => {
  const exec = (cmd: string) => kube(['-n', ns, 'exec', 'deploy/room', '--', 'sh', '-c', cmd]);
  assert.notStrictEqual(exec(tcp('1.1.1.1', 443, 1)).status, 0, 'direct to an outside address fails');
  const viaProxy = exec(`bun -e "fetch('https://api.github.com/zen').then(r=>{console.log(r.status);process.exit(0)}).catch((e)=>{console.log(String(e));process.exit(5)})"`);
  assert.strictEqual(viaProxy.status, 0, 'through the egress proxy to an allowed host works (any answer from the host, whatever its status)' + said(viaProxy));
  const other = 'b58-netpol-probe';
  kube(['create', 'namespace', other]);
  try {
    const image = kube(['-n', ns, 'get', 'deploy/room', '-o', 'jsonpath={.spec.template.spec.containers[0].image}']).stdout.trim();
    const probe = (inNs: string, labels: string, name: string, host: string, port: number, tries: number) => kube(['-n', inNs, 'run', name, '--rm', '-i', '--restart=Never', '--labels=' + labels, '--image=' + image, '--command', '--', 'sh', '-c', tcp(`${host}.${ns}.svc.cluster.local`, port, tries)]);
    const front = 'app.kubernetes.io/name=building58,app.kubernetes.io/component=front';
    const room = 'app.kubernetes.io/name=building58,app.kubernetes.io/component=room';
    { const r = probe(ns, front, 'probe-front', 'room', 8800, 15); assert.strictEqual(r.status, 0, 'control: a front-labelled pod of the room namespace reaches the room, so the probe pod runs and the image pulls' + said(r)); }
    { const r = probe(ns, room, 'probe-room', 'postgres', 5432, 15); assert.strictEqual(r.status, 0, 'control: a room-labelled pod reaches Postgres' + said(r)); }
    { const r = probe(other, front, 'probe-other-room', 'room', 8800, 6); assert.strictEqual(r.status, 3, 'room is not reachable from another namespace: the probe ran and timed out' + said(r)); }
    { const r = probe(other, room, 'probe-other-pg', 'postgres', 5432, 6); assert.strictEqual(r.status, 3, 'Postgres is not reachable from another namespace: the probe ran and timed out' + said(r)); }
  } finally { kube(['delete', 'namespace', other, '--wait=false']); }
});
