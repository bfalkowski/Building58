// The Helm chart in deploy/k8s runs the same four parts as compose.yaml (ticket 1959): room, egress, postgres, front,
// with their limits, capabilities, volumes and health checks. problems() in k8s-chart.ts lists what the chart lacks.
// helm lint and helm template run when helm is installed (HELM names another binary); where it is not, those tests
// are skipped with a message that says so, and the tests of values.yaml, the docs and the secret rules still run.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { CHART, ROOT, compose, readYaml, helmBin, helm, render, problems, dockerfileHealth } from './k8s-chart.ts';

const bin = helmBin();
const needHelm = bin ? {} : { skip: 'helm is not installed: set HELM or install it to run this test' };
const values = () => readYaml(path.join(CHART, 'values.yaml'));
const KEYISH = /(KEY|TOKEN|PASSWORD|SECRET)/;

test('helm lint passes, with and without the Postgres service', needHelm, () => {
  for (const sets of [[], ['postgres.enabled=false']]) {
    const r = helm(bin!, ['lint', CHART, ...sets.flatMap((s) => ['--set', s])]);
    assert.strictEqual(r.status, 0, r.out + r.err);
  }
});

test('the chart has each service, volume, capability, limit and health check of compose.yaml, and the check fails when one is missing', needHelm, () => {
  const c = compose();
  const docs = render(bin!);
  assert.deepStrictEqual(problems(c, docs), []);

  const without = (fn: any) => problems(c, fn(structuredClone(docs)));
  const container = (docs: any[], name: string) => docs.find((d) => d.kind === 'Deployment' && d.metadata.name === name).spec.template.spec.containers[0];
  assert.ok(without((d) => d.filter((x) => !(x.kind === 'Deployment' && x.metadata.name === 'egress'))).some((p) => /egress has no Deployment/.test(p)));
  assert.ok(without((d) => d.filter((x) => !(x.kind === 'PersistentVolumeClaim' && x.metadata.name === 'repos'))).some((p) => /volume repos/.test(p)));
  assert.ok(without((d) => { container(d, 'room').securityContext.capabilities.add.pop(); return d; }).some((p) => /room: added capabilities/.test(p)));
  assert.ok(without((d) => { container(d, 'room').resources.limits.memory = '1Gi'; return d; }).some((p) => /memory limit/.test(p)));
  assert.ok(without((d) => { container(d, 'front').securityContext.readOnlyRootFilesystem = false; return d; }).some((p) => /front: the root/.test(p)));
  assert.ok(without((d) => { container(d, 'postgres').readinessProbe.periodSeconds = 99; return d; }).some((p) => /postgres: the health check timing/.test(p)));
  assert.ok(without((d) => { container(d, 'room').volumeMounts.pop(); return d; }).some((p) => /room: repos is not mounted/.test(p)));
});

test('the room checks its health as the image does, and each pod stays one room per namespace', needHelm, () => {
  const docs = render(bin!);
  const room = docs.find((d) => d.kind === 'Deployment' && d.metadata.name === 'room').spec.template.spec;
  const h = dockerfileHealth();
  const ct = room.containers[0];
  assert.deepStrictEqual(ct.readinessProbe.exec.command, ['bun', '-e', h.command]);
  assert.strictEqual(ct.readinessProbe.periodSeconds, h.interval);
  assert.strictEqual(ct.readinessProbe.timeoutSeconds, h.timeout);
  assert.strictEqual(ct.readinessProbe.failureThreshold, h.retries);
  for (const d of docs.filter((x) => x.kind === 'Deployment')) {
    assert.strictEqual(d.spec.template.spec.enableServiceLinks, false, d.metadata.name + ': a Service named room would set ROOM_PORT');
    assert.strictEqual(d.spec.replicas, 1);
  }
  const env = Object.fromEntries(ct.env.map((e: any) => [e.name, e]));
  assert.strictEqual(env.RELAY_STORE.value, 'postgres');
  assert.match(env.RELAY_DATABASE_URL.value, /^postgres:\/\/building58:\$\(POSTGRES_PASSWORD\)@postgres:5432\/building58$/);
});

test('with postgres.enabled=false there is no Postgres service, volume or connection string', needHelm, () => {
  const docs = render(bin!, ['postgres.enabled=false']);
  assert.ok(!docs.some((d) => d.metadata?.name === 'postgres'), 'nothing named postgres');
  const ct = docs.find((d) => d.kind === 'Deployment' && d.metadata.name === 'room').spec.template.spec.containers[0];
  assert.ok(!ct.env.some((e: any) => /^(RELAY_STORE|RELAY_DATABASE_URL|POSTGRES_PASSWORD)$/.test(e.name)));
});

test('the chart holds no key: the Secret is empty by default, never made when one is named, and a key reaches a pod only from a Secret', needHelm, () => {
  const docs = render(bin!);
  assert.deepStrictEqual(docs.find((d) => d.kind === 'Secret').stringData, {});
  assert.ok(!render(bin!, ['secret.existingSecret=mine']).some((d) => d.kind === 'Secret'));
  const given = render(bin!, ['secret.values.RELAY_KEY=abc']).find((d) => d.kind === 'Secret');
  assert.strictEqual(given.stringData.RELAY_KEY, 'abc');
  for (const d of docs.filter((x) => x.kind === 'Deployment')) {
    for (const e of d.spec.template.spec.containers.flatMap((x: any) => x.env || [])) {
      if (KEYISH.test(e.name)) assert.ok(e.valueFrom?.secretKeyRef, d.metadata.name + ': ' + e.name + ' must come from the Secret');
    }
  }
  const cm = docs.find((d) => d.kind === 'ConfigMap').data;
  assert.ok(!Object.keys(cm).some((k) => KEYISH.test(k)), 'the ConfigMap holds no key');
});

test('values.yaml: the same limits, capabilities and Postgres digest as compose.yaml, and the image is a value', () => {
  const c = compose();
  const v = values();
  assert.strictEqual(v.room.resources.limits.cpu, String(c.services.room.cpus).replace(/\$\{[A-Z_]+:-(.*)\}/, '$1'));
  assert.strictEqual(v.room.resources.limits.memory, String(c.services.room.mem_limit).replace(/\$\{[A-Z_]+:-(\d+)g\}/, '$1Gi'));
  assert.deepStrictEqual(v.room.securityContext.capabilities.add, c.services.room.cap_add);
  assert.deepStrictEqual(v.postgres.securityContext.capabilities.add, c.services.postgres.cap_add);
  const pg = c.services.postgres.image;
  assert.strictEqual(`${v.postgres.image.repository}:${v.postgres.image.tag}@${v.postgres.image.digest}`, pg);
  assert.match(c.services.room.image, new RegExp('^' + v.image.repository + ':'));
  assert.strictEqual(v.image.tag, 'latest');
  assert.ok('digest' in v.image, 'a digest value pins the room image');
  assert.deepStrictEqual(Object.keys(v.persistence).sort(), Object.keys(c.volumes).sort());
  assert.deepStrictEqual(v.secret.values, {}, 'no key in values.yaml');
});

test('docs/kubernetes.md names the k3s install, the kubelet limit that stands for pids_limit, and the digest', () => {
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'kubernetes.md'), 'utf8');
  const most = Math.max(...Object.values<any>(compose().services).map((s) => Number(String(s.pids_limit).replace(/\$\{[A-Z_]+:-(\d+)\}/, '$1'))).filter(Boolean));
  assert.match(doc, new RegExp('pod-max-pids=' + most + '\\b'));
  assert.match(doc, /get\.k3s\.io/);
  assert.match(doc, /helm install/);
  assert.match(doc, /image\.digest/);
});

test('the front policy lets in only the room\'s own namespace by default, and what the person names when set', needHelm, () => {
  const from = (docs: any[]) => docs.find((d) => d.kind === 'NetworkPolicy' && d.metadata.name === 'front').spec.ingress[0].from;
  assert.deepStrictEqual(from(render(bin!)), [{ podSelector: {} }]);
  assert.ok(from(render(bin!)).every((f: any) => !f.namespaceSelector && !f.ipBlock), 'no other namespace, no address');
  assert.deepStrictEqual(from(render(bin!, ['networkPolicy.frontFrom[0].ipBlock.cidr=10.0.0.0/8'])), [{ ipBlock: { cidr: '10.0.0.0/8' } }]);
});
