# Provider Landscape — Sandbox Substrates, APIs, Persistence, and GPU

> **Status:** Proposed design (authored 2026-06-05). Provides the provider-research
> backbone for the decoupled data plane redesign. Every claim grounded against
> published SDK docs or the brief's §1 matrix. Does not contradict the brief.
> Read `README.md` first for context and the gap matrix.

---

This document expands the brief §1 provider matrix into full per-provider
subsections covering substrate, lifecycle API surface, persistence model, GPU
support, cold-start/warm characteristics, reattachment capability, and SDK
language availability. It closes with a "Railway is not a sandbox provider"
section, an interface-mapping table, and a GPU-capable-provider note.

---

## 1. Modal (current production substrate)

### Substrate

- **gVisor-isolated** sandboxes on Modal's container-orchestration platform. Each sandbox is
  an ephemeral, scheduled unit within Modal's global pool.
- Isolation level: **gVisor (runsc)** — a userspace kernel that intercepts syscalls, so the
  sandbox does **NOT** share the host kernel (corrects an earlier "shares kernel" claim;
  verified 3-0 in `./provider-mechanics-and-selection.md` §1 against `modal.com/blog/mem-snapshots`
  + `gvisor.dev`). Modal's memory snapshots are gVisor checkpoint/restore (not CRIU). Not a
  microVM, but stronger-than-plain-container isolation. Modal-managed networking, secrets, volumes.

### Lifecycle API surface (Python SDK — `modal.Sandbox`)

| Operation | SDK method / endpoint |
|---|---|
| Create | `Sandbox.create(*args, image, app, gpu, timeout, ...)` — spawns a sandbox from an `Image` |
| Exec/command | `Sandbox.exec()` — run a command in the sandbox |
| Snapshot | `sandbox.snapshot_filesystem(timeout=55)` → returns an `Image` object (filesystem image) |
| Restore | `Sandbox.create(image=image_snapshot, ...)` — create a new sandbox from the snapshot image |
| Detach / stop | `sandbox.detach()` — releases the client handle; `Sandbox.terminate()` = stop |
| Destroy | `Sandbox.terminate()` or implicit via timeout |
| Status | Poll `Sandbox.status` / `Sandbox.get()` or check against `Sandbox.state` |
| Reattach | `Sandbox.from_id(sandbox_id, client=None)` — static factory returning a live handle |
| Image delete | `modal.experimental.image_delete(image_id)` — removes a persisted snapshot image |

**Endpoints** (internal, used by `packages/modal-infra/src/web_api.py`):
`api_create_sandbox`, `api_stop_sandbox`, `api_snapshot_sandbox`,
`api_restore_sandbox`, `api_delete_image`.

### Persistence model

- **Artifact model.** `snapshot_filesystem()` produces a standalone **Image** with
  an opaque `image_id` (e.g. `"img-...")`. The image persists until explicitly
  deleted via `image_delete()`. Restore = create a new sandbox from that image.
  This `image_id` is the natural `SnapshotRef.ref` — a separate durable
  artifact, not the sandbox identity.
- Filesystem snapshots: 30-day auto-GC for directory-based snapshots; memory
  snapshots expire after 7 days; images created via `snapshot_filesystem()` are
  **not** subject to auto-GC but the documented "persist indefinitely" is
  effectively without explicit deletion (brief §1: "persists, 30-day window"
  refers to directory-type GC; `snapshot_filesystem()` image lifetime is
  indefinite until deleted).
- Max sandbox lifetime: **24 hours** (configurable shorter via
  `DEFAULT_SANDBOX_TIMEOUT_SECONDS=7200` in `manager.py:52`).

### GPU support

- **Yes**, via the `gpu` parameter on `Sandbox.create(gpu="A100", ...)`.
- **CRITICAL INTERACTION:** In this repo, `take_snapshot`
  (`packages/modal-infra/src/sandbox/manager.py:699-728`) is a **filesystem
  wrapper** that calls `snapshot_filesystem()` and is **GPU-safe**. The only
  GPU-incompatible API is Modal's **experimental memory snapshot**
  (`Sandbox._experimental_snapshot` / `SandboxSnapshot`), which captures GPU
  memory state and cannot be resumed after snapshot. Filesystem snapshots
  (`snapshot_filesystem()`) capture only the filesystem layer, not GPU memory
  state. This is why the brief recommends filesystem-based snapshots for
  GPU-capable paths.
- **Consequence:** GPU sandboxes must use filesystem snapshots (the `SnapshotRef`
  model), not memory snapshots. The `SandboxProvider.snapshot()` adapter for
  Modal MUST call `snapshot_filesystem()` (or `take_snapshot`), not the
  experimental memory path, when the sandbox has a GPU.

### Cold-start / warm

- **1-2 seconds** from API call to sandbox ready for most images. Image pulls
  are cached across Modal's pool; GPU nodes may add seconds for allocation.
- No warm-pool mechanism currently wired from the control plane
  (`warm_sandbox`/`api_warm_sandbox` exist in `manager.py:480` but are unused
  from `src/`).

### Reattachment

- **Yes.** `Sandbox.from_id(sandbox_id)` returns a live handle to a running
  sandbox, even from a different process/host. This is how an external
  "permanent controller" could reattach after its own restart.
- `detach()` releases the client's connection without terminating the sandbox.

### SDK languages

- **Python** (primary, first-class). Go SDK exists. No official TypeScript SDK;
  the control plane calls Modal through its HTTP API (snake_case JSON) currently
  built in `src/do/session-do.ts` and `packages/modal-infra`. A `ModalProvider`
  adapter in TS wraps these HTTP calls.

---

## 2. Daytona

### Substrate

- **Sandbox containers** managed by the Daytona agent on a target host (self-hosted
  or Daytona Cloud). Each sandbox is a single-tenant environment with its own
  filesystem, process space, and network.
- Isolation: container-based (default) with support for different target
  architectures. Not a microVM.
- Targets: local Docker, remote VM, or Daytona Cloud. The `target` parameter
  selects the region/compute target.

### Lifecycle API surface (TypeScript SDK — `@daytona/sdk`)

| Operation | SDK method / REST endpoint |
|---|---|
| Initialize | `new Daytona({ apiKey, apiUrl, target })` |
| Create | `daytona.create(params?, opts?)` — `params` supports `{ image, snapshot, language, envVars, autoStopInterval, autoDeleteInterval, ... }` |
| Create from snapshot | `daytona.create({ snapshot: snapshotName, ... })` |
| Fork (copy-on-write) | `sandbox._experimental_fork({ name? }, timeout?)` → returns a new `Sandbox` (V0.165.0+, April 2026) |
| Snapshot | `sandbox._experimental_createSnapshot(name, timeout?)` → `Promise<void>` (marks snapshot by name) |
| Exec / command | `sandbox.process.executeCommand("cmd")` — runs inside the sandbox via the Toolbox API |
| Stop | `sandbox.stop()` — stops the compute without destroying data |
| Start | `sandbox.start()` — restarts a stopped sandbox |
| Destroy | `sandbox.delete()` / auto-delete interval |
| Status | Poll `sandbox.status` / check `Sandbox.state` (states include `running`, `stopped`, `archived`, etc.) |
| Reconnect / attach | `daytona.create()` with an existing sandbox `id` — session reconnect via the Toolbox API |

**REST endpoints** (OpenAPI-accessible):
- `POST /api/sandbox/:id/fork`
- `POST /api/sandbox/:id/snapshot`
- `POST /api/sandbox/:id/start`, `/stop`, `/recover`, `/archive`, `/delete`

### Persistence model

- **Artifact model with a fork twist.** `createSnapshot()` produces a named
  snapshot that persists as a separate artifact. `fork()` creates a copy-on-write
  child sandbox sharing the parent's filesystem base — instant and space-efficient.
  Both are provider-opaque references.
- Daytona snapshots are named strings (user-provided or auto-generated) and
  serve as the `SnapshotRef.ref` value.
- Auto-stop/auto-delete intervals (`autoStopInterval`, `autoDeleteInterval`)
  control ephemerality independently of snapshots. A stopped sandbox persists
  data until the auto-delete fires.
- The `daytona-gpu` snapshot is a pre-built snapshot with GPU drivers and tools
  — creating from it gives a GPU-ready sandbox.

### GPU support

- **Yes**, via the `daytona-gpu` pre-built snapshot: `daytona.create({ snapshot:
  "daytona-gpu", ephemeral: true, target: "us-east-1" })`.
- Daytona's snapshot mode (filesystem-based) does not involve GPU memory
  captures — equivalent to Modal's filesystem snapshot. **No known GPU/snapshot
  incompatibility.**
- GPUs are per-create configuration: target region must support GPU instances.

### Cold-start / warm

- **Cold: 5-15 seconds** (image pull + target provisioning). **Warm: <90ms**
  (reconnect to an already-booted sandbox via Toolbox API).
- The fork operation is nearly instant (copy-on-write) once the parent sandbox
  exists — useful for rapid workspace cloning.

### Reattachment

- **Yes.** The Daytona agent maintains a persistent connection to the sandbox.
  Clients reconnect via `sandbox.process`, `sandbox.files`, etc. through the
  Toolbox API. A disconnected client can reattach by referencing the sandbox `id`.
- Session continuity across client reconnects is a Daytona SDK design goal.

### SDK languages

- **TypeScript** (first-class, dual ESM/CJS), **Python**, Go, Java, Ruby, plus
  REST/OpenAPI. The TS SDK works in Node, Bun, Next.js, Cloudflare Workers
  (with compat flag), and AWS Lambda.
- Viable for a TypeScript-based Agent Controller to use directly.

---

## 3. e2b (e2b.dev)

### Substrate

- **Firecracker microVM** — each sandbox is a lightweight KVM-based microVM
  running a custom Linux kernel. Stronger isolation than containers; each VM
  has its own kernel, no shared host surface.
- Sandboxes are created via the e2b API and accessed over a websocket-based connection layer.

### Lifecycle API surface (TypeScript SDK — `e2b`)

| Operation | SDK method / REST endpoint |
|---|---|
| Create | `Sandbox.create({ timeoutMs, metadata, ... })` — spawns a new microVM |
| Exec / command | `sandbox.commands.run(cmd)` / `sandbox.files.write(path, data)` / `sandbox.files.read(path)` |
| Pause | `sandbox.pause(opts?)` → `Promise<boolean>` (instance method) / `Sandbox.pause(sandboxId, opts?)` (static) |
| Resume / connect | `Sandbox.connect(sandboxId)` → `Promise<Sandbox>` — connects and auto-resumes if paused |
| Auto-resume lifecycle | `Sandbox.create({ lifecycle: { onTimeout: "pause", autoResume: true } })` — pauses on timeout, auto-resumes on next operation |
| Kill (stop) | `sandbox.kill()` — terminates the sandbox; data lost |
| Destroy | `sandbox.kill()` / implicit sandbox expiry |
| List paused | Platform API — list sandboxes by ID (GET `/sandboxes` filtered by paused status) |
| Status | Platform API endpoint / sandbox instance state poll |

**REST endpoints** (Platform API):
- `POST /sandboxes/{sandboxID}/resume` — resume with optional timeout
- `POST /sandboxes/{sandboxID}/pause`

### Persistence model

- **Identity model.** Pausing does NOT create a separate snapshot artifact. The
  sandbox's **filesystem + memory** are preserved by the platform while paused,
  and the sandbox ID becomes the reference. Resume returns to the identical state.
- The sandbox id itself IS the ref — no separate `imageId`/`snapshotId`. In the
  `SnapshotRef` abstraction, `ref` would be the sandbox id.
- **`autoResume: true`** with `onTimeout: "pause"` means a timed-out sandbox
  auto-pauses and then auto-resumes transparently on the next operation (file
  read, command, HTTP request to a tunneled URL). The client never needs to
  call `connect()` explicitly for basic operations.
- On `kill()`, all state is lost. No persistent snapshot artifact survives the
  sandbox.

### GPU support

- **Limited.** e2b's Firecracker-based microVMs have limited GPU support. The
  brief matrix marks it as "limited" — not a primary GPU substrate. For
  GPU-capable workloads, prefer Modal (fs-snapshot), Daytona, or Fly.
- No GPU/snapshot caveats apply because e2b is not a primary GPU candidate.

### Cold-start / warm

- **Cold: <200-500ms** — the fastest cold start of the set. Firecracker boots a
  microVM in ~125ms; adding the base image and tooling keeps full provisioning
  under half a second.
- Warm: effectively instant via `autoResume` — paused microVMs resume on access.

### Reattachment

- **Yes, and it is the default experience.** `Sandbox.create()` returns a
  `Sandbox` instance. If the client disconnects and re-connects with the same
  sandbox ID (via `Sandbox.connect(sandboxId)`), the sandbox resumes. With
  `autoResume: true`, even that explicit connect is unnecessary for most ops.
- A permanent controller could hold the sandbox id and reconnect on restart.

### SDK languages

- **TypeScript** (first-class) and **Python**. Both support the full lifecycle
  API. TS SDK is ESM/CJS dual-mode.

---

## 4. Fly Machines

### Substrate

- **Firecracker microVM** — same hypervisor as e2b, but managed under Fly.io's
  platform. Each Machine is a microVM scheduled across Fly's global locations.
- Strong isolation: separate kernel per machine. Fly additionally provides
  global Anycast networking, per-machine volumes (persistent storage), and
  per-second billing.
- **Sprites** (Jan 2026) add a higher-level abstraction: checkpoint-based
  environments running on Fly Machines with a dedicated API.

### Lifecycle API surface (REST — `fly.io Machines API` + Sprites API)

#### Machines API

| Operation | REST endpoint |
|---|---|
| Create | `POST /v1/apps/{app_name}/machines` — body includes image, config, region, etc. |
| Exec / command | `POST /v1/apps/{app_name}/machines/{machine_id}/exec` (SSH-like exec) |
| Suspend (snapshot) | `POST /v1/apps/{app_name}/machines/{machine_id}/suspend` — pauses VM + saves a state snapshot including memory |
| Start (restore) | `POST /v1/apps/{app_name}/machines/{machine_id}/start` — resumes from suspended snapshot (falls back to cold boot) |
| Stop | `POST /v1/apps/{app_name}/machines/{machine_id}/stop` — stops without suspending |
| Delete / destroy | `DELETE /v1/apps/{app_name}/machines/{machine_id}` |
| Status | `GET /v1/apps/{app_name}/machines/{machine_id}` |
| Wait | `GET /v1/apps/{app_name}/machines/{machine_id}/wait?state=running` |
| List | `GET /v1/apps/{app_name}/machines` |
| Lease | `POST /v1/apps/{app_name}/machines/{machine_id}/lease` — lock for exclusive access |

#### Sprites API (January 2026 — higher-level checkpoint model)

| Operation | REST endpoint |
|---|---|
| Create checkpoint | `POST /v1/sprites/{name}/checkpoint` — captures full filesystem state (NDJSON progress) |
| List checkpoints | `GET /v1/sprites/{name}/checkpoints` |
| Get checkpoint | `GET /v1/sprites/{name}/checkpoints/{checkpoint_id}` |
| Restore checkpoint | `POST /v1/sprites/{name}/checkpoints/{checkpoint_id}/restore` — rollback to checkpoint (NDJSON progress) |

Sprites checkpoints are copy-on-write metadata operations — milliseconds to
create, incremental storage. They live in object storage (JuiceFS-like) with a
durable metadata layer.

### Persistence model

- **Dual model.**
  1. **Machine suspend** saves a VM+memory snapshot tied to the machine identity.
     Restart attempts to resume from this snapshot. Not a separately addressable
     artifact — the machine id carries the snapshot implicitly.
  2. **Sprites checkpoints** are separate, named, durable artifacts (checkpoint
     ids) — artifact model. Checkpoints can be listed, copied, and restored
     independently of the running Sprite.
- Machines have optional Fly Volumes for persistent data; volumes survive
  machine stops and restarts but are separate from snapshot state.
- For use as a sandbox substrate, the Sprite checkpoint model maps cleanly to
  `SnapshotRef.ref`. Machine suspend/start does not produce a
  separately-addressable ref.

### GPU support

- **Yes.** Fly Machines support GPU instances (NVIDIA L40S, A100 in some
  regions). GPU configuration is part of the machine create payload (e.g.
  `"gpu": "l40s"`).
- Machine suspend includes memory, but GPU memory is NOT guaranteed to survive
  suspend/resume — this is a hardware limitation, not a Fly limitation.
- **Recommendation:** for GPU machines, use Sprites filesystem checkpoints
  (not machine suspend), or keep the machine running rather than suspend.
  This is architecturally similar to Modal's constraint: GPU works with
  filesystem persistence, not memory persistence.

### Cold-start / warm

- **Cold: ~300ms** (microVM boot + image pull). With Fly's global cache,
  subsequent boots are faster.
- **Suspend/resume: near-instant** for memory snapshot resume (metadata
  shuffle). If resume fails, falls back to cold boot (root FS preserved).
- **Sprite checkpoint restore:** milliseconds (metadata operation on
  copy-on-write store).

### Reattachment

- **Yes.** Machines are long-lived entities identifiable by machine id. An
  external controller can `GET /v1/apps/{app_name}/machines/{machine_id}` to
  check status and `POST /.../start` to resume a suspended machine. The
  Machine API is REST, stateless on the client side — any client with a token
  can reattach.

### SDK languages

- **REST API only** (official). Community SDKs in Go, JS/TS (`@flydotio/fly`),
  and Python wrap the REST endpoints. The control plane can use `fetch`/native
  HTTP — no heavy SDK dependency needed.

---

## 5. Railway is not a sandbox provider

Railway is a **deployment platform**, not a per-run sandbox substrate. It
manages long-running services, cron jobs, and one-off deployments, not
interactive coding sandboxes with sub-second create/resume semantics.

### What Railway provides

- **GraphQL API** at `https://backboard.railway.com/graphql/v2` (authenticated
  via `RAILWAY_TOKEN`) and a newer **REST Public API** for service/deployment
  CRUD. Both manage projects, services, environments, deployments, variables,
  volumes, and domains.
- **Nixpacks/Railpack build detection:** Railway inspects the source repository
  and auto-detects the language/runtime (Node, Python, Go, Rust, etc.),
  installs dependencies, builds, and deploys. This is **not** a sandbox
  create/exec lifecycle — it is a CI-like build→deploy pipeline.
- **Services and environments:** a service maps to a codebase (or Docker image);
  an environment is a deployment target (production, preview, staging).
  Deployments are immutable containers launched from build artifacts.
- **GPU support:** weak/emerging. Railway is not a primary GPU compute target.

### Why it is a candidate HOST, not a candidate substrate

The brief §1 and the architecture direction (§4) identify Railway as a
potential home for the **permanent Agent Controller service** (T2 topology).
As an always-on container hosting platform with:

- A GraphQL API for management
- Nixpacks build detection (conceptually overlapping with environment-profiles
  autodiscovery from the `environment-profiles` skill, design pack §06)

Railway could run the TS-based Agent Controller, Postgres (or link to Neon),
and provide a stable endpoint the sandboxes connect to. It does NOT replace
the per-run sandbox substrate.

**Overlap with environment-autodiscovery:** Nixpacks inspects `package.json`,
`requirements.txt`, `Gemfile`, etc. to decide how to build. The
environment-profiles skill's auto-discovery would inspect similar files to
determine setup commands, test commands, and base image — the two could share
an inspection layer or Railway could be a fallback build provider.

### SDK languages

- **GraphQL** (primary) + **REST Public API**. Community TS SDKs exist
  (`railway-dotenv`, `railway-ts`). No official SDK — API calls are direct
  HTTP/GraphQL requests.

---

## 6. Local Docker and Kubernetes (briefly)

These are not first-class sandbox providers in the current architecture but
are important for local development, CI, and self-hosted deployments.

### Docker

| Aspect | Detail |
|---|---|
| Substrate | **Containers** via the Docker daemon. Weakest isolation (shared kernel). |
| Create | `docker run` / Docker SDK for TS (`dockerode` npm package) → `container.create` |
| Exec | `docker exec` / `container.exec` |
| Snapshot | `docker commit` — commits a container to an image (artifact model). No built-in pause/memory snapshot (only `docker pause` which freezes processes). |
| Restore | `docker run` from the committed image. |
| Stop | `docker stop` / `container.stop` |
| Destroy | `docker rm` / `container.remove` |
| GPU | **Yes** via `--gpus all` / `nvidia-container-toolkit`. No interference with `docker commit` (filesystem only). |
| Lifetime | Unlimited (container runs until stopped). |
| SDK | `dockerode` (TS), `docker-py` (Python). |

### Kubernetes

| Aspect | Detail |
|---|---|
| Substrate | **Pods** (one or more containers) scheduled on a cluster. Containers per runtime (Docker, containerd). Stronger isolation via namespace + cgroups. |
| Create | `kubectl run` / Kubernetes SDK for TS (`@kubernetes/client-node`) → `CoreV1Api.createNamespacedPod` |
| Exec | `kubectl exec` / `CoreV1Api.connectGetNamespacedPodExec` |
| Snapshot | No direct snapshot API. Requires external volume snapshot (CSI) or `docker commit` on the container level. Ephemeral by design. |
| Restore | No direct restore; re-create pod from image. |
| Stop | Scale to 0 / delete pod / set replica count |
| Destroy | `kubectl delete pod` / `CoreV1Api.deleteNamespacedPod` |
| GPU | **Yes** via `nvidia.com/gpu` resource. Snapshot identical constraint to Docker. |
| Lifetime | Depends on controller (Job, Deployment, bare Pod). |
| SDK | `@kubernetes/client-node` (TS), `kubernetes` (Python). |

For this redesign, Docker/K8s serve as:
1. **A third provider adapter target** — proves the `SandboxProvider` interface
   is truly provider-neutral.
2. **Local development substrate** — a `DockerProvider` lets developers run
   sandboxes locally without Modal/Daytona credentials.
3. **Self-hosted deployment** of the Agent Controller (on K8s).

---

## 7. Mapping to the SandboxProvider interface

Per the reconciled interface (R2 from the brief):

```ts
interface SandboxProvider {
  create(contract, opts): Promise<SandboxHandle>;
  restore(contract, snapshot, opts): Promise<SandboxHandle>;
  snapshot(handle, reason): Promise<SnapshotRef>;
  reattach(handle): Promise<SandboxHandle | null>;
  stop(handle): Promise<void>;
  destroy(handle): Promise<void>;
  getStatus(handle): Promise<SandboxStatus>;
}
```

| Interface method | Modal | Daytona | e2b | Fly Machines | Docker |
|---|---|---|---|---|---|
| `create` | `Sandbox.create(...)` via `api_create_sandbox` | `daytona.create(params)` | `Sandbox.create({timeoutMs, lifecycle})` | `POST /v1/apps/{app}/machines` | `dockerode` `container.create` / K8s `createNamespacedPod` |
| `restore` | `Sandbox.create(image=snapshot_image)` via `api_restore_sandbox` | `daytona.create({snapshot: snapshotName})` | `Sandbox.connect(sandboxId)` (resume by identity) | `POST /v1/sprites/{name}/checkpoints/{id}/restore` or `POST .../machines/{id}/start` | `docker run` from committed image |
| `snapshot` | `sandbox.snapshot_filesystem()` → `image.object_id` | `sandbox._experimental_createSnapshot(name)` → name string | `sandbox.pause()` — identity preserved; no separate artifact | `POST /v1/sprites/{name}/checkpoint` or `POST .../machines/{id}/suspend` | `docker commit` → image id |
| `reattach` | `Sandbox.from_id(sandbox_id)` | reconnect-by-id | `Sandbox.connect(sandboxId)` | `GET .../machines/{id}` then `start` | `container.inspect`+restart |
| `stop` | `sandbox.terminate()` via `api_stop_sandbox` | `sandbox.stop()` | `sandbox.kill()` | `POST .../machines/{id}/stop` | `container.stop` |
| `destroy` | `sandbox.terminate()` + `image_delete(image_id)` | `sandbox.delete()` | `sandbox.kill()` (no separate artifact) | `DELETE /v1/apps/{app}/machines/{id}` | `container.remove` |
| `getStatus` | Poll `Sandbox.state` / health endpoint | Poll `sandbox.status` / SDK state enum | State from SDK; platform API for paused list | `GET .../machines/{id}` → `state` field | `container.inspect` → `State` |

### SnapshotRef mapping

| Provider | `SnapshotRef.ref` value type | Persistence model |
|---|---|---|
| Modal | `image_id` string from `snapshot_filesystem()` | Artifact — image persists until deleted |
| Daytona | Snapshot name string | Artifact — named snapshot; fork creates live child, not a ref |
| e2b | Sandbox id (paused) | Identity — the paused sandbox IS the snapshot |
| Fly (Sprites) | Checkpoint id | Artifact — checkpoint persists on object storage |
| Fly (Machines) | Machine id (suspended) | Identity — suspend state lives with the machine |
| Docker | `docker commit` image id | Artifact — image in local daemon or registry |

---

## 8. GPU-capable providers to keep wired

**Two constraints intersect: GPU availability × snapshot compatibility.**

| Provider | GPU | Snapshot with GPU | Recommendation |
|---|---|---|---|
| **Modal** | Yes (A100/A10G/etc.) | Filesystem snapshot OK; memory/experimental snapshots NOT compatible | Keep as primary GPU + fs-snapshot path. Adapter MUST route to `snapshot_filesystem()` for GPU sandboxes. |
| **Daytona** | Yes (via `daytona-gpu` snapshot) | Filesystem snapshot — no known conflict | Keep as alternative GPU provider. Snapshot semantics match Modal's fs-snapshot. Best TS SDK support. |
| **Fly Machines** | Yes (L40S, A100 regions) | Sprites checkpoint OK; machine suspend loses GPU memory | Keep for GPU, but use Sprites filesystem checkpoints (not suspend) for snapshot/restore. |
| **e2b** | Limited | N/A | Not a GPU candidate. Use for fast non-GPU workloads. |
| Docker | Yes (NVIDIA toolkit) | `docker commit` fine | GPU for local dev only. |

**Minimum viable GPU set:** keep Modal + Daytona wired. If one goes down,
the other covers GPU sandbox capacity. Fly adds a third for geographic
diversity. All three are artifact-model snapshot providers, so the
`SnapshotRef` abstraction maps uniformly — no identity-model special case
needed for GPU.
