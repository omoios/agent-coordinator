# model-gateway — the swappable layer in front of providers

The control plane talks to **one neutral interface**, `ModelGateway` (`types.ts`),
never to LiteLLM or Bifrost directly. That is the whole point: the gateway is a
replaceable layer. Three adapters implement it; `selectModelGateway(env)` picks one.

## The three adapters

| Adapter | `name` | BYOK | Backs onto |
|---|---|---|---|
| `LiteLLMGateway` (`litellm-gateway.ts`) | `litellm` | ❌ `byok:false` | `src/lib/litellm.ts` (proxy on `:4000`, prod `litellm.omoios.dev`) |
| `BifrostGateway` (`bifrost-gateway.ts`) | `bifrost` | ✅ `byok:true` | Bifrost governance API (`/api/governance/*`, `/api/providers/*`) |
| `DirectProviderGateway` (`direct-provider-gateway.ts`) | `direct` | ✅ BYOK-direct | no managed gateway — the tenant's own provider key (a tenant secret) is used directly against the provider |

**BYOK** = registering a *tenant's own provider key* as a routable model at
runtime. LiteLLM OSS can't (`/model/new` is Enterprise-gated), so
`LiteLLMGateway.registerProviderKey` fails closed with `GatewayUnsupportedError`.
Bifrost OSS can, so it's a first-class adapter. Branch on
`gw.capabilities.byok` before relying on it.

## Selection — `selectModelGateway(env)` (`index.ts`)

`MODEL_GATEWAY` env var picks the implementation; **defaults to `litellm`** in code,
but the **current prod deployment sets `direct`** (`DirectProviderGateway` — no managed
gateway; the tenant's own provider key is used directly). `"bifrost"` selects the
BYOK-capable self-hosted adapter; an unknown value throws (`index.ts:32`). The spawn path
(`src/do/session-do.ts`) calls `selectModelGateway(env)`
and depends only on the returned `ModelGateway` — never on a concrete class.

Required env per adapter (`src/env.ts`): LiteLLM → `LITELLM_BASE_URL` +
`LITELLM_MASTER_KEY`; Bifrost → `BIFROST_BASE_URL` (+ optional `BIFROST_API_KEY`).
`isConfigured()` reflects whether those are present.

## Tenant → Group → Principal

Both gateways are 3-level and budget-cascading; only the vocabulary differs, which
the adapters hide:

```
neutral   Tenant ──→ Group ──→ run key   (+ registerProviderKey for BYOK)
LiteLLM   Organization → Team → Key       (createLiteLLMOrganization / Team / mintRunVirtualKey)
Bifrost   Customer    → Team → VirtualKey  (/api/governance/customers | teams | virtual-keys)
```

`createTenant` → org/customer, `createGroup` → team (under a `tenantRef`),
`mintRunKey` → the run-scoped key (rolls up to `groupRef` for attribution). The
neutral hierarchy maps 1:1 onto the control plane's Better-Auth model
(organization → team → member); see `infra/litellm/PROTOTYPING.md § Multi-tenant`.

## The `mintRunKey` contract → `{ secret, ref }`

`mintRunKey(input: RunKeyInput)` returns a `MintedRunKey`:

- **`secret`** — what the run uses as `OPENAI_API_KEY` against `sandboxBaseUrl()`.
- **`ref`** — the opaque handle for `revokeKey(ref)`, stored in the
  `litellm_virtual_key` column on spawn.

**Why `ref` differs by gateway:** LiteLLM revokes by the key value itself, so
`ref === secret`. Bifrost revokes by the *virtual-key id*, which is **not** the
`sk-bf-…` value — so `ref` = the VK id and `secret` = the value. Always revoke by
`ref`, never assume it equals the secret. `mintRunKey` throws (fail-closed) on any
failure; `revokeKey` is best-effort (returns `false`, never throws).

## Smokes

- **Contract suite:** `npx vitest run test/model-gateway.test.ts` — selection, the
  BYOK split, and each adapter's wire shape (stubbed `fetch`, no live gateway).
- **LiteLLM (live integration):** `npm run smoke:gateway` (`test/e2e/gateway-smoke.ts`)
  — drives the *real* `selectModelGateway` module against the `:4000` proxy:
  mint → `dev-mock` completion → revoke → confirm revoked → assert BYOK rejected.
- **Bifrost (live integration):** `npx tsx test/e2e/gateway-smoke-bifrost.ts` — boot
  Bifrost first (`docker run … maximhq/bifrost`, see `infra/bifrost/probe.sh`), then
  this drives the `BifrostGateway` adapter end-to-end: BYOK register → customer →
  team → mint (`sk-bf-…`, `ref !== secret`) → revoke.
- **Gateway-agnostic harnesses** (proxy-level, not the module): `infra/litellm/smoke.sh`,
  `infra/bifrost/probe.sh`.
