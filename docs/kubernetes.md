# Running a room on Kubernetes (k3s, one server)

Docker Compose (`compose.yaml`) stays the supported way to run a room. The Helm chart in `deploy/k8s/` runs the same four parts, room,
egress proxy, Postgres and front, so one room can live in one namespace, made from one template. It is prepared, not yet the way the live
room runs. One release is one room: install it once for each namespace.

## What maps to what

| compose.yaml | The chart |
| --- | --- |
| services `room`, `egress`, `postgres`, `front` | one Deployment and one Service each, with the same names (Postgres only with `postgres.enabled`, on by default) |
| `cpus`, `mem_limit` of the room | `room.resources.limits` (4 CPUs, 8Gi) |
| `no-new-privileges`, `cap_drop`, `cap_add` | `allowPrivilegeEscalation: false` and `capabilities`, in `values.yaml` for each service |
| `read_only`, `tmpfs: /tmp`, `user: node` | `readOnlyRootFilesystem`, an in-memory `/tmp`, `runAsUser: 1000` |
| `pids_limit` | not set by a pod: see below |
| volumes `state`, `repos`, `claude`, `building58`, `egress`, `postgres` | one PersistentVolumeClaim each, kept when you uninstall |
| health checks | readiness probes with the same command and timing. The room's is the image's `HEALTHCHECK` |
| `depends_on` | init containers that wait for the egress proxy and Postgres |
| the `inside` network | NetworkPolicies: see The network boundary below |
| `.env` | one ConfigMap (`config:`) and one Secret (`secret:`) |
| the port on 127.0.0.1 | a ClusterIP Service, reached with `kubectl port-forward`, which listens on 127.0.0.1 only. The front's NetworkPolicy lets in only pods of the room's own namespace (`networkPolicy.frontFrom`) |

A pod cannot set a limit on its processes. The kubelet sets one for every pod, so the install below starts k3s with
`--kubelet-arg=pod-max-pids=4096`, the room's `pids_limit`.

## Install

1. On the server, install k3s, with the process limit:

       curl -sfL https://get.k3s.io | INSTALL_K3S_EXEC="server --kubelet-arg=pod-max-pids=4096" sh -

   k3s brings a local-path storage class (the claims use it) and enforces NetworkPolicies. Install `helm` and `kubectl`, and read the
   cluster with `export KUBECONFIG=/etc/rancher/k3s/k3s.yaml`.

2. Pin the image. The chart's tag is `latest`, like compose.yaml. Find the digest of the release you want and set it, so a moved tag
   changes nothing:

       docker buildx imagetools inspect ghcr.io/bfalkowski/building58:0.7.0

3. Write your keys to a file of your own, outside git (the secret check stops a commit that holds them). The names are the keys of
   `.env.example`:

       secret:
         values:
           RELAY_KEY: <24 characters or more>
           CLAUDE_CODE_OAUTH_TOKEN: <token>
           GITHUB_APP_ID: "<id>"
           GITHUB_APP_PRIVATE_KEY: <base64 on one line>
           POSTGRES_PASSWORD: <a long hex password: it goes into a URL>
       config:
         ROOM_REPOS: owner/name
       image:
         tag: 0.7.0
         digest: sha256:<the digest from step 2>

   Or make the Secret yourself, with these keys, and name it with `--set secret.existingSecret=<name>`.

4. Install:

       helm install room ./deploy/k8s -n myroom --create-namespace -f my-room.yaml

   The room uses the Postgres store (`docs/postgres.md`): the chart sets `RELAY_STORE` and the connection string, and the first start
   imports an empty state. To move a room that has files, follow `docs/postgres.md` first.

5. Open the page on this computer:

       kubectl -n myroom port-forward svc/front 8787:8800

   then `http://localhost:8787/office/?channel=office&key=<your RELAY_KEY>`. The page can run any command in the room, so do not put an
   Ingress or a LoadBalancer in front of the Service.

## The network boundary

The NetworkPolicies (`deploy/k8s/templates/networkpolicy.yaml`) give the boundary of compose's `inside` network:

- The room reaches only the egress proxy (3128), Postgres (5432) and DNS. Postgres reaches nothing. Only the front reaches the room, and
  only the room reaches Postgres and the egress proxy. Each rule names pods of the room's own namespace, so a pod of another namespace
  cannot reach the room or Postgres.
- DNS is allowed to pods labelled `k8s-app: kube-dns`. A cluster with NodeLocal DNSCache, or DNS pods with another label, needs that rule changed, or the room and the proxy lose DNS with no clear error.
- Only the egress proxy reaches the internet, and not the cluster's own addresses: `networkPolicy.insideCidrs` (the private ranges by
  default) is left out of its way. If your pod or service range is public, add it there.

A NetworkPolicy does nothing unless the cluster's network layer enforces it, and the default of some clusters does not: the room would
then reach the internet directly, with no error. Layers that enforce it: k3s (its built-in controller, kube-router based), Calico,
Cilium, and Antrea. Layers that do not: Flannel alone (k3s with `--disable-network-policy`, kind's default, minikube's default), and
kubenet. A managed cluster needs the network policy option turned on (GKE Dataplane V2 or Calico, AKS Azure or Calico, EKS VPC CNI with
network policy enabled). Check it before you rely on it: from the room pod, `kubectl -n myroom exec deploy/room -- bun -e "require('net').connect(443,'1.1.1.1').on('connect',()=>console.log('OPEN'))"`
must print nothing.

`relay/test/k8s-network.test.ts` checks the rules from `helm template`. Its live test, run with `K8S_LIVE=1 K8S_NAMESPACE=myroom` against
an installed release, checks in a real cluster that a direct request from the room fails, the same request through the egress proxy to an
allowed host succeeds, and a pod of another namespace cannot reach the room or Postgres. It needs a cluster that enforces NetworkPolicy.

## The start helper in a pod

The chart has the `sessions` service of `compose.yaml` (the start helper of `docs/manual/session-containers.md`), with its volumes `shared`, `helper` and `holders`, so the chart and the compose file keep the same parts. A pod has no container runtime socket, and this chart gives it none, so the helper runs idle and refuses every request with that reason. The setting **Run each Dev session in its own container** then does nothing useful on Kubernetes: a Dev session that asks for a container does not start, and says why. It never runs outside one. Sessions as pods are a later part (`docs/design/session-containers.md`, How it maps to Kubernetes). A network policy lets nothing reach or leave the helper's pod.

## Update and rollback in a pod

Update works as in compose: it pulls new relay code into the Building58 volume (`/home/node/building58`, the `building58` claim) and
restarts the relay, which the container's first process (`relay/container-forward.ts`) starts again. The container and the pod do not
restart. If the new relay does not answer its check within `RELAY_ROLLBACK_SECONDS`, the supervisor checks out the last good commit
(the relay's record of the last commit that passed its check) and starts the relay on it. What differs from compose:

- **The liveness probe.** The room has a liveness probe next to its startup and readiness probes (`room.livenessProbe`,
  `room.livenessCommand`). A relay that is down for a moment is the normal middle of an Update, so before it exits for a restart the
  relay writes the time to `update-restart` in the state volume (`relay/restart-mark.ts`). For `room.env.RELAY_UPDATE_MARK_SECONDS`
  (300) after that, a failed `/health` still passes the probe, which covers the restart, the check, and a rollback with its install.
  After the window a relay that still does not answer fails the probe three times (30 seconds apart) and the kubelet restarts the
  container. The mark is a plain file because the probe cannot read PostgreSQL. A restart that takes longer than the window needs a
  larger value, and `RELAY_ROLLBACK_SECONDS` plus the install time of a rollback is what it must cover.
- **A pod that comes back runs the last good commit.** The code that runs is the one in the `building58` claim, not the image's copy.
  The first start copies the image's folder in once, and later starts run what the claim holds, so a deleted or restarted pod
  runs the commit Update left there, or the last good one after a rollback. The state, the sessions' folders and the saved sessions
  are in their claims and in Postgres, and the new relay takes each session back.
- **A new image does not undo an Update.** `helm upgrade` with a new `image.tag` changes the image's copy, which is used only when
  the `building58` claim is empty. To run the code of a release on a room that has updated itself, press Update in the room, or
  delete the claim's contents on purpose.
- **Compose's `HEALTHCHECK` is only a readiness probe, so it never restarts anything.** The liveness probe is the one new way a pod
  restarts the room by itself, and it is in the chart only.

To check it in a throwaway cluster: press Update to a new commit and watch `kubectl -n myroom get pod -w`, where `RESTARTS` must stay
the same and the pod `Ready`. For a bad commit, the relay log (`kubectl -n myroom logs deploy/room`) says it rolled back, and the room
ends healthy on the last good commit. Then `kubectl -n myroom delete pod -l app.kubernetes.io/component=room`: the new pod runs
`git -C /home/node/building58 rev-parse HEAD` as before. `relay/test/k8s-update-probe.test.ts` runs the probe against a fake `/health`.

## Check and change it

- `helm lint deploy/k8s` and `helm template room deploy/k8s` check the chart. `bun run test` runs both when helm is installed, and says
  so when it is not (`relay/test/k8s-chart.test.ts`). The same test fails when the chart lacks a service, volume, capability, limit or
  health check of `compose.yaml`.
- To upgrade, change `image.tag` and `image.digest`, then `helm upgrade room ./deploy/k8s -n myroom -f my-room.yaml`. The Deployments
  stop the old pod before the new one starts, since each claim is for one pod.
- `helm uninstall` keeps the claims, and so the room's state. Delete them by hand to start over.
- Another room is another namespace and another file of keys: install the chart again with a new `-n`.

Not in the chart: a second server, an operator, autoscaling, or any change to a running Compose room.
