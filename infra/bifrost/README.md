# Bifrost spike — gateway-layer BYOK evaluation

A throwaway evaluation of [Bifrost](https://github.com/maximhq/bifrost) (Maxim AI's
Go LLM gateway) as a **swappable alternative to LiteLLM** for the model-gateway
layer, driven by one question: *does its open-source core do BYOK?*

Run it: `./infra/bifrost/probe.sh` (boots Bifrost in Docker on `:8089`, drives the
governance API, prints evidence, tears down). LiteLLM keeps `:4000`.

## Verdict: yes — BYOK + full hierarchy in the OSS (Apache-2.0) core

Confirmed live against `maximhq/bifrost` (no license), the exact thing LiteLLM
OSS could **not** do:

| Capability | LiteLLM OSS (our build) | Bifrost OSS — confirmed in this spike |
|---|---|---|
| Register a tenant's own provider key at runtime via API | ❌ `/model/new` → *Enterprise* | ✅ `POST /api/providers/{provider}/keys` → returns key id, value stored masked |
| Org/tenant → team → key hierarchy w/ budgets | ✅ org→team→key | ✅ customer→team→virtual-key, budget at each level |
| Per-key provider/model scoping | ✅ | ✅ `provider_configs[].keys` / `allowed_models` per virtual key |
| Governance enforced at the gateway | ✅ | ✅ no-VK request → `401` |
| Governance available without a paid tier | ⚠️ advanced bits Enterprise | ✅ `plugin status: governance - active` on the OSS image |

What the spike showed step by step:
1. **BYOK registration** — `POST /api/providers/openai/keys` stored a tenant key
   and returned its id; the value is masked (`sk-t****LDER`) in every later read.
2. **Hierarchy** — `customer` (Acme) → `team` (Engineering, `customer_id` linked)
   → `virtual-key` (`sk-bf-…`, `team_id` linked), each with its own budget.
3. **Enforcement** — a completion with no virtual key is rejected `401`.
4. **Routing to the BYOK key** — a VK completion routes to the registered tenant
   key; here it fails at the *upstream's* auth (`Incorrect API key`) only because
   the spike uses a **placeholder** value — which itself proves the VK used that
   key. Swap a real key (+ a provider `base_url` for OpenAI-compatible providers
   like Z.ai) for a green completion.

## Mapping note (vs LiteLLM)

Both gateways are 3-level and budget-cascading; only the top tier is named
differently. This is why the control plane should target a **neutral** interface:

```
neutral:   Tenant ──→ Group ──→ PrincipalKey   (+ registerProviderKey for BYOK)
LiteLLM:   Organization → Team → Key(user_id)   registerProviderKey = ❌ OSS
Bifrost:   Customer    → Team → VirtualKey       registerProviderKey = ✅ OSS
```

Client auth header differs too: LiteLLM uses `Authorization: Bearer sk-…`;
Bifrost accepts `x-bf-vk: sk-bf-…` (or `Authorization: Bearer`).

## Files

| File | Role |
|---|---|
| `config.json` | minimal Bifrost config — `config_store: sqlite` (enables governance + UI) |
| `probe.sh` | reproducible boot → BYOK + hierarchy → evidence → teardown |
| `data/` | gitignored runtime (`config.db`, `logs.db`) — created/removed by the probe |

Not wired into `acdev`/`docker-compose.dev.yml` — this is an evaluation, not part
of the running stack.
