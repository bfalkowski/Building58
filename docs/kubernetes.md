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
| the `inside` network | NetworkPolicies: the room reaches only egress, Postgres and DNS, and only the front reaches the room |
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

## Check and change it

- `helm lint deploy/k8s` and `helm template room deploy/k8s` check the chart. `bun run test` runs both when helm is installed, and says
  so when it is not (`relay/test/k8s-chart.test.ts`). The same test fails when the chart lacks a service, volume, capability, limit or
  health check of `compose.yaml`.
- To upgrade, change `image.tag` and `image.digest`, then `helm upgrade room ./deploy/k8s -n myroom -f my-room.yaml`. The Deployments
  stop the old pod before the new one starts, since each claim is for one pod.
- `helm uninstall` keeps the claims, and so the room's state. Delete them by hand to start over.
- Another room is another namespace and another file of keys: install the chart again with a new `-n`.

Not in the chart: a second server, an operator, autoscaling, or any change to a running Compose room.
