# Architecture — Ports & Adapters (the whole-app map)

> **Status:** Proposed map (authored 2026-06-05). The hexagonal spec for the agent
> data plane: every external dependency is a **port** (interface) with a **real**
> adapter and an **in-memory Fake**, so the domain runs end-to-end on a laptop with
> no cloud, and a real adapter is "fill the slot + pass the conformance suite."
> Builds on `./decoupled-architecture.md`, `./provider-landscape.md`,
> `./policy-enforcement.md`. **NOTE:** two reference links the requester mentioned
> did not arrive — provider/secret-manager/protocol inventories here are from
> first-party research (ACP, LiteLLM, Portkey, External-Secrets) and should be
> reconciled against those links when provided.

## 1. The shape

The domain core — `AgentController` ("run an agent in a sandbox, stream what
happens, persist it") — depends **only on ports**. Nothing concrete. Each port has:
- a **Fake** (in-memory, deterministic, no I/O) — the *cheapest* rung, and
- one or more **real** adapters — the costlier rungs.

```
            ┌──────────────── AgentController (domain core — ports only) ─────────────────┐
            │  startRun · prompt · cancel · snapshot · refreshCredentials · recoverOrphans │
            └──┬──────────┬───────────┬──────────────┬──────────────┬───────────┬──────────┘
   SandboxProvider  CodingAgent  ModelGateway   SecretsManager  CredentialMinter  EventSink (+Clock/Ids)
       │              │            │                │               │              │
   ┌───┴───┐      ┌───┴───┐    ┌───┴───┐        ┌───┴───┐       ┌───┴───┐      ┌───┴───┐
  Fake/Docker/   Fake/      Fake/Own/        Fake/AESGCM/    Fake/GitHub/   Memory/SQLite/
  Modal/Daytona  OpenCode   Portkey/LiteLLM  Vault/CloudSM   real-minters   Postgres
```

The control plane wires the **real** column; tests + the laptop harness wire the
**Fake** column. Same domain code, both ways.

## 2. The port set

| Port | Responsibility | Real adapter(s) | Fake | Aligns to | Status |
|---|---|---|---|---|---|
| `SandboxProvider` | create/restore/snapshot/reattach/stop/destroy/getStatus | Modal · Daytona · **LocalDocker** | `FakeProvider` | — | ✅ built (+Docker new) |
| `CodingAgent` | session start → prompt → **event stream** → stop/status | OpenCode · Claude Code · Gemini · Codex | `FakeCodingAgent` | **ACP** (JSON-RPC `session/*`) | ✅ built (align to ACP) |
| `ModelGateway` | mint run-scoped key, expose `baseUrl`, route, meter, revoke | **OwnGateway** · Portkey · LiteLLM | `FakeGateway` | OpenAI-compatible | ❌ **new** |
| `SecretsManager` | get/set/list/delete tenant-scoped secrets | AES-GCM+`tenant_secret` · Vault · cloud-SM | `FakeSecrets` | **ESO GenericStore** | ❌ new (wrap existing) |
| `CredentialMinter` | GitHub-App token · sandbox auth token · gateway key | `github-token-resolver` + minters | `FakeMinter` | — | ❌ new (wrap existing) |
| `EventSink` | append-on-arrival · replay (`resumeFrom`) | Postgres · **SQLite** | `MemoryEventSink` | — | ✅ built (+SQLite new) |
| `Clock` / `Ids` | `now()`, id generation | system | seeded/fixed | — | ❌ new (tiny; determinism) |

## 3. Cheapest → most-expensive ladders (per port)

Build **bottom-up**; the bottom rung needs no infra and runs in milliseconds.

- **EventSink:** `Memory` → **`SQLite`** (local file, requester's "SQLite before Postgres") → `Postgres` (pg0 → Neon).
- **SandboxProvider** (the requester's rungs): `Memory` (pure in-mem) → `Storage` (in-mem + a persisted fs/volume) → `LocalDocker` (real container on the dev box) → `Server` (a long-running local process on a port) → **`Cloud`** (Modal/Daytona) *last*.
- **ModelGateway:** `Fake` → `OwnGateway` (local) → `Portkey`/`LiteLLM` (local) → hosted.
- **CodingAgent:** `Fake` → real OpenCode (local subprocess) → cloud agent.
- **SecretsManager:** `Fake` → AES-GCM+SQLite → AES-GCM+Postgres → Vault/cloud-SM.

**Rule:** Modal/real-LLM/real-secrets are always the *top* rung. Everything below them is exercised first, exhaustively, locally.

## 4. The golden event contract (from ACP)

Any coding agent (OpenCode, Claude Code, Gemini, Codex — all speak ACP) is driven
through the `CodingAgent` port; its `session/update` stream maps to our
`AgentEvent`. The **canonical sequence** a healthy run emits:

```
session_start
  → ( token            // ACP message_chunk (assistant text)
    | reasoning         // ACP thought chunk
    | tool_call         // ACP tool call requested
    | tool_result       // ACP tool call completed
    | step_finish )*    // ACP plan / step boundary
  → execution_complete  // ACP PromptResponse stop_reason
```

Variants: `error` (any phase), `snapshot_*` (lifecycle), `push_*` (git). Each
event carries a **monotonic `seq`** per message (exactly-once via the UNIQUE
`(run_id, seq)` sink). This sequence is a **golden fixture**: `FakeCodingAgent`
emits it, the walking-skeleton harness asserts it, and every real agent must
reproduce it — the event-stream conformance contract.

## 5. ModelGateway — how the LiteLLM problem dissolves

LiteLLM's OSS `/key/generate` exists; its *governance* (rotation, budget caps,
audit) is Enterprise-gated — which is why it's behind a port, not hardwired. The
gateway is **OpenAI-compatible**: the control plane mints a run-scoped key, the
sandbox calls `baseUrl/chat/completions` with it, the control plane meters + revokes.

```ts
export interface RunKey { key: string; baseUrl: string; expiresAt: number | null; }
export interface ModelGateway {
  readonly name: string;
  mintRunKey(input: { runId: string; allowedRoutes: string[]; maxSpendCents?: number | null; ttlSeconds?: number }): Promise<RunKey>;
  getUsage(runId: string): Promise<{ spentCents: number; tokens: number }>;
  revokeRunKey(runId: string): Promise<void>;
}
```

Adapters: `OwnGateway` (our minter, optionally fronting the **Portkey OSS routing
gateway** — itself Hono/Workers, same stack as our control plane), `LiteLLMGateway`
(`/key/generate` + `/key/info` + `/spend/*`), `FakeGateway` (returns `fake-key`,
records every mint/usage/revoke for assertions). **Contract change:** the
`model.gateway: z.literal("litellm")` is generalized to a closed **allow-list
enum** of gateway-adapter names (`"litellm" | "portkey" | "own"`) — no LiteLLM
assumption, no default, and it still rejects a *provider* name (e.g. "anthropic")
that is not a gateway. (A free `z.string()` was considered; the enum is a
deliberate allow-list that preserves the provider-name rejection.)

## 6. SecretsManager — follow the established convention

External-Secrets' `GenericStore` and the cloud SMs converge on one shape:
get/set/list/delete over **scoped refs**, backend pluggable. Don't reinvent:

```ts
export interface SecretRef { tenantId: string; key: string; }
export interface SecretsManager {
  readonly name: string;
  get(ref: SecretRef): Promise<string | null>;
  set(ref: SecretRef, value: string): Promise<void>;
  list(scope: { tenantId: string }): Promise<string[]>;   // keys only, never values
  delete(ref: SecretRef): Promise<void>;
}
```

Backends: the existing per-tenant **AES-GCM + `tenant_secret`** (wrapped), Vault,
cloud-SM, `FakeSecrets` (in-mem map). **Invariants preserved:** control plane is
the secret authority; secrets ride `CreateOpts`, never the `AgentRunContract`; the
`RESERVED_SYSTEM_KEYS` merge stays a single shared function (`mergeSandboxEnvVars`).

## 7. Testing — cheapest → most-expensive (push coverage DOWN)

| Tier | Cost | What runs | Coverage goal |
|---|---|---|---|
| **0** | free, ms | pure unit + **in-memory walking skeleton** (all Fakes) + conformance suites + **fault/malformed-data injection** | **exhaustive** — every branch, every edge case, every garbage input |
| **1** | cheap, sec | SQLite EventSink + LocalDocker sandbox + local gateway | integration of the local rungs |
| **2** | moderate | real Postgres (pg0) + local-server sandboxes | persistence + lifecycle realism |
| **3** | $$ / network | real Modal/Daytona + real LLM + hosted gateway | **smoke only** — a handful of happy-path + 1-2 failure paths |

The whole point: a real run never has to touch Tier 3 to be *confident* — Tier 0
already proved the logic against Fakes that satisfy the same contracts.

## 8. Fault / malformed-data matrix (Tier 0, the heavy fan-out)

For every port, throw garbage and assert **reject-with-typed-error OR notify —
never silent corruption or crash**. Examples (non-exhaustive; the per-port suites enumerate):

| Port | Hostile input | Expected |
|---|---|---|
| Contract | missing/extra fields, `defaultRoute ∉ allowedRoutes`, gateway not litellm-only | parse rejects with a precise error |
| EventSink | duplicate `(run_id, seq)`, non-monotonic seq, huge payload, null/NaN seq | dedup (ON CONFLICT) / reject; never corrupt order |
| SandboxProvider | snapshot ref from a *different* provider, restore of a destroyed id, double-create | typed error, no partial state |
| ModelGateway | mint with empty `allowedRoutes`, gateway returns 5xx/HTML/garbage, expired key | typed error + surfaced, no crash |
| SecretsManager | shell metachars / path traversal in key, cross-tenant ref, oversized value | reject (mirrors `mcp-config` validation) |
| CodingAgent | malformed SSE/event, out-of-order seq, stream that never ends, agent dies mid-prompt | timeout/`error` event, controller recovers |
| CredentialMinter | mint failure, token expired mid-run, clock skew | `refreshCredentials` / typed error |

## 9. "It just fits" — the swap ladder

1. Stand up the **all-Fakes walking skeleton** (Tier 0) — full run lifecycle in-memory.
2. Swap **one port** at a time for its next rung up, gated by that port's
   **conformance suite** (the suite is the slot's exact shape).
3. Modal/real-LLM/real-secrets land **last**, by which point the entire flow is
   proven. The "cutover" (`doSpawn` → `SandboxProvider`) becomes "wire the real
   adapter instead of the Fake" — no integration surprise.

## 10. New surface this map implies (tracked as build tasks)

- `src/lib/gateway/model-gateway.ts` (`ModelGateway` + `RunKey`) + `FakeGateway`.
- `src/lib/secrets/secrets-manager.ts` (`SecretsManager` + `SecretRef`) + `FakeSecrets` (wrap the existing secret-repo).
- `CredentialMinter` port + `FakeMinter`; `Clock`/`Ids` injectables.
- `SqliteEventSink`; `LocalDockerProvider` (+ the `Memory`/`Storage`/`Server` rungs as the ladder fills).
- The walking-skeleton harness + the golden-event fixture + the per-port fault suites.
- Contract: generalize `model.gateway` — **DONE** (allow-list enum `litellm|portkey|own`).
