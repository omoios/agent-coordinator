# Provider Mechanics & Selection — Sandboxes & Snapshots

> **Status:** Research-grounded reference (2026-06-05). Findings verified by a deep-research
> pass (24/25 claims survived 3-vote adversarial verification). Read `./README.md` for the
> gap matrix and `./target-architecture.md` for the adapter interface. This file answers
> *"how do these providers actually work, and which can we swap to?"*

The data plane runs on **Modal** today. The goal is a `SandboxProvider` seam (Slice 7) so
Modal / Daytona / E2B / Beam are swappable behind one interface. This doc records the
**mechanism facts** that drive that decision and, critically, **what leaks through the
abstraction** so the seam is designed around reality instead of wishful symmetry.

Raw research output (cited, with confidence + vote tallies) is the source for everything
below; the memory `sandbox-provider-swap-research` is the durable index.

> **Reconciliation note.** `./provider-landscape.md` (authored in parallel, same day) covers
> the **SDK API surface + GPU/snapshot constraints** per provider; this doc covers the
> **adversarially-verified connectivity / egress / snapshot-semantics + reliability** angle it
> doesn't. They are complementary. **One contradiction to resolve:** `provider-landscape.md`
> §1 calls Modal *"container-based … shares kernel with the host."* This research (verified
> 3-0 against `modal.com/blog/mem-snapshots` + `gvisor.dev`) found Modal runs on **gVisor
> (runsc)**, a userspace kernel that does **not** share the host kernel. The gVisor fact is
> the verified one. A future pass should merge these two docs into one and adopt it.

---

## 1. The one fact that reframes everything

**No sandbox provider preserves a live network connection across a snapshot.** Every
snapshot / pause / resume — on Modal, E2B, Blaxel, and any CRIU-style checkpoint — **drops
the bridge's outbound WebSocket.**

- Modal docs (verified 3-0): *"open TCP connections will be closed automatically when a
  snapshot is taken, and will need to be reopened when the snapshot is restored."*
- E2B docs (verified 3-0): *"During the snapshot, the sandbox is temporarily paused and
  resumed. This causes all active connections (e.g. WebSocket, PTY, command streams) to be
  dropped"* — and E2B issue #899 shows real 404/409 reconnect errors in production.
- Blaxel docs (verified 3-0): standby snapshots capture filesystem + memory + running
  processes *"but not external network connections … which will automatically time out and
  close."*

**Consequence for us:** the bridge's reconnect + event-buffer + ack-resend loop
(`packages/sandbox-runtime/.../bridge.py`) is **not defensive cruft — it is the portable
invariant that makes providers swappable.** Because every provider behaves identically here
(the socket dies on snapshot), the reconnect loop is the single place that absorbs the
difference. Design the adapter so *everything except the snapshot ref and egress policy*
flows back through that loop, and the seam stays clean.

---

## 2. Our Cloudflare control-plane design is the correct (cheap) case

Verified against Cloudflare docs + workerd #4864 (3-0):

- DO WebSocket **hibernation works only for INCOMING / server-side** connections accepted
  via `ctx.acceptWebSocket()`. There is **no hibernation for outgoing** `new WebSocket(url)`.
- Because our **sandbox dials OUT and the `SessionDO` is the server**, we are squarely in
  the hibernatable case: the DO is evicted from memory after idle while the client stays
  connected to Cloudflare's edge, and **GB-s billing stops during hibernation**.
- The opposite design (a DO that dials out itself) **cannot hibernate and stays pinned in
  memory for the entire connection lifetime.** We avoided that.
- On hibernation the DO's **in-memory state is reset** and the constructor re-runs;
  cross-hibernation state must live in DO storage. Our private SQLite
  (`session/messages/events/…`) + FIFO-queue-as-rows is exactly the prescribed pattern, and
  it's *why* critical events need `ackId` + re-send — the DO can be evicted between steps.

**Takeaway:** the architecture is validated. Don't "fix" the reconnect/ack machinery; it's
load-bearing for both provider-portability (§1) and DO hibernation (§2).

---

## 3. Snapshot taxonomy (the thing that actually differs)

Two fundamentally different snapshot models. This distinction is the crux of the swap
decision and the main thing that leaks through the adapter.

| Model | Captures | Loses | Cost / speed | Who |
|---|---|---|---|---|
| **Filesystem-only** (image diff) | modified files vs base image | all running processes, memory | cheap; only changed files stored | Modal fs-snapshot; Daytona checkpoint (late) |
| **Filesystem + memory** (checkpoint) | full process tree: memory, fds, registers, PID, env | live network connections (always); GPU (historically) | heavier; sized by RAM | Modal mem-snapshot (gVisor), E2B, Blaxel |

**Correction to an earlier internal claim:** Modal is *not* filesystem-only. Modal has
**both** — filesystem snapshots (Images) **and** memory snapshots via **gVisor (runsc)
checkpoint/restore** (not CRIU — gVisor reimplemented C/R in userspace for security). Modal's
mem-snapshot blog: *"complete restore of a Python program, with the notable exception of live
network connections and NVIDIA GPU state."* Our restore path re-runs git sync because of how
`doSpawn` is wired (`RESTORED_FROM_SNAPSHOT` → `_update_existing_repo`), **not** because
Modal can't resume a live process.

---

## 4. Per-provider mechanism table (verified)

| | Isolation | Snapshot | Long-lived **outbound** WS | Lifetime caps | Filter |
|---|---|---|---|---|---|
| **Modal** | gVisor (runsc) | fs (Image diff) **+ memory** (gVisor C/R, full process tree) | ✅ unrestricted — **but an outbound WS does *not* count as `idle_timeout` activity**; keep the heartbeat | 5 min default, **24 h hard cap** → snapshot-relay beyond | ✅ |
| **E2B** | microVM | **fs + memory** point-in-time; pause ~4 s/GiB, resume ~1 s | ✅ unrestricted | **300 s default idle; max 24 h (Pro/Team), 1 h (free)**; auto-pause opt-in beta | ✅ |
| **Blaxel** | microVM | **fs + memory** standby snapshots | ✅ unrestricted; **WS ping/pong resets the idle timer** (heartbeat keeps it warm) | **15 min idle → standby** (~15 s transition); standby indefinite, zero compute; drops WS on standby | ✅ |
| **Daytona** | container/VM | **OCI image template (fs)**; no live memory checkpoint documented; lightweight **checkpoints arrived late** (#2528 none Sep 2025 → impl #3807 Feb 2026) | ⚠️ **egress gated by account tier** — tiers 1-2 **cannot** hold an arbitrary outbound WS; an outbound WS does **not** count as activity → call `refreshActivity()` (bug #4805) | **auto-stop 15 min default; auto-archive 7 d**; max runtime unconfirmed (24 h secondary) | ⚠️ conditional |
| **Beam** | runc + gVisor | **fs only** (memory undocumented) | CIDR-allowlist egress (≤10, no hostnames), default open | ~180 s default idle; ~24 h max (unconfirmed) | ⚠️ fs-only |

### The Daytona caveat (the real adapter-leak)

Daytona's outbound egress is **tier-gated**, and the allowlist mechanism is hostile to an
edge control plane (all verified 3-0):

- Tiers 1-2: *"Network access is restricted and cannot be overridden at the sandbox level"*
  (essential-services allowlist only). A control-plane WS endpoint is **not** in that list.
- Tiers 3-4: full internet by default, configurable.
- The per-sandbox allowlist is **IPv4-CIDR-only — no hostnames, no domains, no IPv6**, every
  entry needs a `/prefix`, **max 10 entries**. A Cloudflare Worker sits behind rotating
  anycast IPs, so pinning egress to a CIDR is fragile even on tiers 3-4.
- Real Tier-2 user (GitHub #3960): *"most of my stack requires internet access like ngrok …
  breaks in the cloud due to the internet restriction."*

**Verdict:** Daytona is viable for this system **only on tiers 3-4**, and you should never
try to lock its egress down to the control plane. Modal, E2B, and Blaxel cleanly satisfy
"fs+memory snapshot + unrestricted long-lived outbound WS."

**Counterweight — Daytona's testability edge:** Daytona OSS is the **only one of the four that
runs a real sandbox on the developer's laptop** (`docker compose up`, Docker-in-Docker runner).
Modal and E2B are cloud-only — testing against the *real* provider requires a public tunnel
(`./local-to-prod-playbook.md` §1). So Daytona trades a harder egress story for a uniquely
easy local-loop story. Weigh both, not just the egress caveat.

---

## 5. Landscape survey (filter: fs(+memory) snapshot + long-lived outbound WS)

Filter = **filesystem (ideally + memory) snapshot/restore** AND a **long-lived outbound WS**
(unrestricted egress, not idle-killed). The four primaries are in §4; this widens to everything
else found. (Overlaps `./provider-landscape.md`, which covers Modal/Daytona/e2b/Fly/Railway/
Docker/K8s SDK surfaces; the rows below are the *newer* entrants it doesn't.)

| Provider | Isolation | Snapshot | Outbound long-lived WS | Lifetime caps | Filter |
|---|---|---|---|---|---|
| **CodeSandbox SDK** | Firecracker µVM | **fs + memory** (Firecracker mem-snapshot; resume ~0.5-2 s; mem retained 7 d) | ✅ unrestricted — but a WS **no longer auto-wakes** a hibernating box (Feb 2025); drive wakeups from your side | hibernate 300 s free / 1800 s Pro; **max 86400 s (24 h)** | ✅ **strongest** |
| **Cloudflare Sandbox SDK** | container (CF Containers) | **fs only** (memory "on roadmap") | ✅ unrestricted; PTY-over-WS; **`keepAlive:true`** + 30 s pings prevent sleep; server-side output buffer replays on reconnect | 10 min idle default (`keepAlive` disables) | ⚠️ no mem-snap yet — **but most native to our stack** |
| **Fly Machines** | Firecracker µVM | **fs + memory** (`suspend`) | ✅ unrestricted; drops on suspend | **suspend ≤ 2 GB RAM**; no hard max | ⚠️ 2 GB suspend cap |
| **Morph (InfiniBranch)** | µVM (VMM undisclosed) | **fs + memory**, **live fork/branch** < 250 ms | egress undocumented | `ttl_seconds`, no hard max | ⚠️ unique live-fork; egress unverified |
| **Runloop** | custom hypervisor (VM+container) | **disk only** | ✅ configurable; keepalive required | inactivity-based; keepalive | ⚠️ disk-only |
| **Northflank** | Kata + Cloud Hypervisor | **fs only** (scale-to-zero; volume persists) | ✅ unrestricted; configurable | no hard cap | ⚠️ no mem-snap |
| **Vercel Sandbox** | Firecracker µVM | **fs only** | ✅ unrestricted; egress firewall | default 5 min; **Pro max 5 h** | ⚠️ fs-only + 5 h cap |
| **microsandbox** | libkrun µVM (self-host) | **none** (host-synced dir, no checkpoint API) | TSI networking | undocumented | ❌ no snapshot API |
| **Replit** | hardened containers | fs + DB CoW; no process memory | closed; user can't configure egress | session-scoped | ❌ closed, no API |
| **Beam** | runc + gVisor | **fs only** (memory undocumented) | CIDR-allowlist egress (≤10, no hostnames), default open; ~180 s idle | ~24 h (unconfirmed) | ⚠️ fs-only; egress ambiguous |

**Standouts for our decision:**
- **CodeSandbox SDK** — the best new "fs+memory + unrestricted outbound + 24 h" fit after Modal/E2B. Worth a real look as a swap target.
- **Cloudflare Sandbox SDK** — uniquely **native to this stack**: a `SessionDO` could drive the sandbox directly via `@cloudflare/sandbox`, collapsing the dial-back problem entirely (no external control plane to reach). The blocker is **no memory snapshot yet** (fs-only) — which is exactly your "don't leave Modal lightly" concern. Track its roadmap; if memory snapshots ship, it becomes the obvious endgame.
- **Morph** — the only one offering **live VM fork/branch** (snapshot a running VM into N parallel copies). Niche, but a superpower for parallel-agent exploration if you ever want it.
- **Fly Machines** — solid fs+memory, but the **2 GB suspend cap** rules it out for heavy agent RAM.

---

## 6. What the adapter CANNOT hide (design the seam around these)

The `SandboxProvider` interface (`create/restore/snapshot/stop/destroy/getStatus`,
`./target-architecture.md` §2) hides almost everything — **except two fields that are
genuinely provider-specific and must be surfaced explicitly, not abstracted away:**

1. **Snapshot ref** — an opaque per-provider ID (Modal Image id, E2B paused-sandbox id,
   Daytona snapshot/checkpoint id). Keep it provider-tagged in `SnapshotRef.provider` +
   `SnapshotRef.imageId` (already in the target design). Never assume cross-provider
   restore: a `ref.provider !== currentProvider` is a cold-create, by construction.
2. **Egress capability** — a provider **+ account-tier** property, not a runtime call.
   The contract should carry an explicit egress/provider-capability field so the spawn path
   can reject a provider that can't reach the control plane *before* booting a doomed sandbox.

Everything else — including the universal WS-drop-on-snapshot — absorbs into the bridge's
reconnect loop (§1). That's the whole reason the seam can stay clean.

### Restore must re-fetch secrets

Every memory snapshot bakes in the env that was live at snapshot time. On restore the adapter
**must re-fetch current secrets** (don't trust the snapshot's baked-in env) — aligns with the
multi-tenant restore-re-fetch requirement. Snapshot the filesystem, not the trust.

### Our seam is more complete than the OSS frameworks (validation)

Checked against the two most-cited open-source agent runners:
- **OpenHands** — its `Runtime` (V0) / `SandboxService` (V1) interfaces expose lifecycle
  (`start`/`resume`/`get`) + action dispatch over an in-sandbox HTTP `ActionExecutionServer`,
  but **no `snapshot`/`restore`** — snapshot is treated as external platform infrastructure.
- **SWE-ReX** (SWE-agent's runtime) — a deliberately thin 9-method `AbstractRuntime`
  (`is_alive`/`create_session`/`run_in_session`/`execute`/`read_file`/`write_file`/`upload`/…)
  with **no snapshot/restore** at all.

**Neither exposes snapshot/restore through its provider abstraction.** They either push it to the
substrate or omit it. So the proposed `SandboxProvider` (`create/restore/snapshot/stop/destroy/
getStatus`) is **novel and better-matched to a persistent-session control plane** — not
reinventing a wheel. The corollary: there's no off-the-shelf interface to copy, so the snapshot
ref + egress-leak handling (§6) is ours to get right.

---

## 7. Sources

Primary docs and verified practitioner sources (full citations in the research output /
`sandbox-provider-swap-research` memory):

- Modal: `modal.com/docs/guide/sandboxes`, `/sandbox-snapshots`, `modal.com/blog/mem-snapshots`
- E2B: `e2b.dev/docs/sandbox/snapshots`, `/persistence`, GitHub e2b-dev/e2b #899
- Daytona: `daytona.io/docs/en/network-limits/`, GitHub daytonaio/daytona #2528, #3960, #3357
- Blaxel: `docs.blaxel.ai/Sandboxes/Overview`
- Cloudflare DO hibernation: `developers.cloudflare.com/durable-objects/best-practices/websockets/`,
  `/concepts/durable-object-lifecycle/`, workerd #4864
- gVisor C/R: `gvisor.dev/docs/user_guide/checkpoint_restore/`
