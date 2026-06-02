# Secrets, BYOK, and Runtime Config — Current vs Intended

> Read-only architecture review. Branch `docs/agent-architecture-review`. Evidence cited as `file:line`.
> Compares the **current** `agent-coordinator` implementation against the intended design in `docs/design/background-agent-architecture-pack/04-secrets-byok-and-preferences.md` and `05-environments-and-docker-images.md`.

## TL;DR

The secret-at-rest story is solid and matches the pack's intent: per-tenant secrets in D1, encrypted with **per-tenant AES-GCM keys derived via HKDF** from a master `ENCRYPTION_KEY` and the `organization_id`, injected at spawn time as env vars with reserved system keys overriding user values, and **never baked into images**. Where the implementation diverges sharply from the pack:

- **No model proxy.** BYOK is *direct passthrough* — vendor API keys go straight into the sandbox environment. The pack's central recommendation (a run-scoped model-proxy token that enables metering, redaction, fallback, and audit) does not exist.
- **No structured preference resolution.** There is no `PreferenceProfile` and no platform→org→team→repo→user→session resolution chain. "Preferences" are limited to a per-session `model` and `reasoning_effort`.
- **No `EnvironmentProfile`.** None of the repo-environment-profile data model from pack §05 exists.
- **Redaction is thin.** A best-effort regex (`redactSnippet`) on a single smoke-test field, plus git-stderr URL redaction in the sandbox. There is no global event/log scrubbing.

Verdict legend: **Exists clearly** / **Exists partially** / **Implied but missing** / **Not present**.

---

## 1. Where are secrets stored?

**Exists clearly.** Tenant secrets live in the D1 `tenant_secret` table (`src/db/app-schema.ts:51-92`):

```
tenant_secret
  id, organizationId, key,
  encryptedValue, keyVersion, keyId, iv, tag,   -- ciphertext + crypto metadata
  repoOwner, repoName, excludedRepos,           -- org-level vs repo-scoped
  createdByUserId, createdAt, updatedAt
```

Two partial-unique indexes separate **org-level** secrets (`repoOwner IS NULL`) from **repo-scoped** ones (`repoOwner IS NOT NULL`), so a tenant can hold one org-default and per-repo overrides for the same key (`app-schema.ts:78-91`).

The API surface is `GET/PUT/DELETE /api/secrets[/:key]` (`src/index.ts:780-917`). **Values are write-only** — `list()` returns only keys + timestamps + scope, never plaintext (`secret-repo.ts:182-213`). A web UI exists at `/secrets` (`packages/web/src/routes/Secrets.tsx`), whose header comment correctly documents the HKDF / per-tenant AES-GCM model.

There is **no Cloudflare-side Secrets Vault** beyond this table; platform secrets (`MODAL_API_SECRET`, `GITHUB_APP_PRIVATE_KEY`, etc.) are Wrangler secrets, and the shared LLM fallback keys live in a Modal `llm-secrets` secret (`packages/modal-infra/src/app.py:42-53`).

## 2. Are they encrypted? (per-tenant AES-GCM / HKDF)

**Exists clearly.** `src/lib/crypto.ts`:

- `deriveTenantKey` (`crypto.ts:105-134`) does `HMAC-SHA256(masterKey, "tenant-secret-key:${organizationId}")` and imports the result as an AES-GCM key. Two tenants with the same plaintext + same master key produce different ciphertext and **cannot decrypt each other's data** — tenant isolation by key derivation.
- `encrypt` uses a fresh 96-bit random IV per value and stores `encryptedValue / iv / tag / keyVersion / keyId` (`crypto.ts:161-191`).
- **Key rotation** is supported: `decryptWithFallback` tries the current key, then `ENCRYPTION_KEY_PREVIOUS`, and reports which succeeded (`crypto.ts:238-262`), logging `secrets.key_rotation_fallback` when the previous key was used (`secret-repo.ts:272-277`).
- **Fail-closed on provider keys**: a decryption failure for any key in `PROVIDER_API_KEYS` (`crypto.ts:67-79`) throws and halts spawn; non-provider keys that fail are silently skipped (`secret-repo.ts:280-285`, `:1343-1352`).

Repo-scoping resolution — `getEffectiveForRepo` (`secret-repo.ts:344-425`) — computes `(org secrets − excluded_repos) + repo-scoped overrides`, with repo-scoped values winning on collision.

```mermaid
flowchart LR
  M[ENCRYPTION_KEY master] -->|HKDF + org_id| K[per-tenant AES-GCM key]
  P[plaintext secret] -->|encrypt + random IV| C[ciphertext + iv + tag]
  C --> D[(tenant_secret D1)]
  D -->|decryptWithFallback| K
  K --> O[plaintext at spawn]
```

## 3. Injected at runtime or baked into images?

**Exists clearly — injected at runtime; nothing baked.**

Spawn path (`src/do/session-do.ts:1385-1526`):

1. `fetchTenantSecrets` (`:1300-1365`) decrypts via `getEffectiveForRepo` (repo-scoped) or `getAllDecrypted` (org-wide).
2. `buildSandboxEnvVars` (`:1262-1288`) merges **user secrets first, then system vars override** the reserved keys. `RESERVED_SYSTEM_KEYS` = `SANDBOX_ID, CONTROL_PLANE_URL, SANDBOX_AUTH_TOKEN, REPO_OWNER, REPO_NAME, PYTHONUNBUFFERED` (`:26-33`). This ordering is a privilege-escalation guard — a malicious user secret cannot shadow a system-critical key.
3. Decrypted values are sent to Modal as `user_env_vars` in `createConfig` (`:1521-1524`) over the HMAC-authed Modal HTTP call.
4. Modal re-applies the same precedence (`manager.py:294-309`) and, **only for keys the tenant did not set**, falls back to the shared `llm-secrets` via `_inject_fallback_secrets` (`manager.py:124-148`). The shared secret is never passed to `Sandbox.create()` directly (`manager.py:330-340`).

**No secrets in images.** `packages/modal-infra/src/images/base.py:163-174` `.env({...})` contains only `HOME/PATH/PYTHONPATH/NODE_PATH/cache-buster` — zero API keys. This matches pack §"Do not bake secrets into images".

GitHub credentials follow the pack's "short-lived installation token" guidance: a GitHub App installation token is resolved at spawn (`session-do.ts:1419-1438`) and injected as `VCS_CLONE_TOKEN`/`GITHUB_TOKEN` (`manager.py:249-268`), never the user's OAuth token.

```mermaid
sequenceDiagram
  participant DO as SessionDO
  participant D1 as tenant_secret (D1)
  participant Modal
  participant Sbx as Sandbox env
  DO->>D1: getEffectiveForRepo(org, repo)
  D1-->>DO: decrypted {key: value}
  DO->>DO: buildSandboxEnvVars (reserved keys win)
  DO->>Modal: createConfig.user_env_vars (HMAC auth)
  Modal->>Modal: merge + fallback to llm-secrets for missing keys
  Modal->>Sbx: env vars (plaintext, runtime only)
```

## 4. Model proxy or vendor keys passed directly (BYOK)?

**Vendor keys passed directly. The pack's model proxy is _Not present_.**

- The sandbox runtime reads provider keys straight from its environment: `bridge.py:43-52` (`_PROVIDER_SECRET_MAP`: anthropic→`ANTHROPIC_API_KEY`, openai→`OPENAI_API_KEY`, zai-coding-plan→`ZAI_API_KEY`, …) and surfaces remediation referencing the raw env var on auth failure (`bridge.py:946-954`).
- A repo-wide grep for `model.?proxy`, `MODEL_PROXY`, `run.?token`, `bootstrap.json`, `runContract` returns **empty** across `src/` and the Python packages.

Consequences vs pack §"Prefer a model proxy": the platform cannot centrally enforce tenant/model limits, cannot meter at the proxy, cannot redact at the proxy, and cannot do provider fallback through a proxy. The pack's two-stage just-in-time bootstrap (`POST /internal/agent-runs/{runId}/bootstrap` returning model/github/preferences/policies/skills) does not exist; secrets are pushed at spawn instead of pulled JIT.

`provider_usage` (`app-schema.ts:94-115`) does record cost/provider/model per `step_finish` event (`session-do.ts:828-860`, non-blocking), but this is **post-hoc accounting, not an enforcement gate** — there is no place where a limit is checked before a call.

## 5. Are preferences resolved in a structured way? (PreferenceProfile)

**Not present.** No `PreferenceProfile`; grep for `PreferenceProfile|codingStyle|prStyle|agentBehavior|resolvePreference` is empty in source.

The only per-session "preferences" are:

- `model` and `reasoning_effort` columns on the DO `session` row (`session-do.ts:88-89`), set at session/message creation (`index.ts:605-606, 655-656`) and forwarded to the sandbox via `SESSION_CONFIG` (`manager.py:327-328`).
- `sandbox_settings` — a TEXT blob, but it holds **feature flags** (`terminalEnabled`, `tunnelPorts`), not the coding/PR preferences the pack describes.

The pack's resolution chain (platform → org → team → repo → environment → user → session) and the rendered "Active Preferences" prompt block are entirely absent.

## 6. Are logs/events redacted?

**Exists partially.**

- `redactSnippet` (`src/lib/redact-snippet.ts`) — best-effort regex masking `sk-…`, `key-…`, `Bearer …`, and `api_key/token/secret/password = value`. Its own comment calls it "defense-in-depth only." It is applied to exactly **one** field: the smoke-test `response_snippet` (`session-do.ts:1854`).
- Secret-injection logs deliberately log **key names only, never values** (`session-do.ts:1457-1492`, event `secrets.injected`).
- In the sandbox, `_redact_git_stderr` (`bridge.py:233-239`) strips `user@host` credentials from git push error output.

The pack's broader checklist ("redact known secret values and secret-looking strings" everywhere they could surface — terminal logs, run events, traces) is **not** met globally. Structured run events are persisted verbatim (`JSON.stringify(event)`, `session-do.ts:581`) with no scrubbing pass; the protection relied upon is that injected secrets rarely appear in model output and that system keys override user keys.

---

## Gap summary (Secrets / BYOK / Runtime config)

| Domain object (pack) | Status | Evidence |
|---|---|---|
| Tenant secret store | Exists clearly | `app-schema.ts:51-92` |
| Per-tenant AES-GCM / HKDF encryption | Exists clearly | `crypto.ts:105-134` |
| Key rotation (current+previous) | Exists clearly | `crypto.ts:238-262` |
| Repo-scoped secrets + exclusions | Exists clearly | `secret-repo.ts:344-425` |
| Runtime injection, no image baking | Exists clearly | `session-do.ts:1262-1288`, `images/base.py:163-174` |
| Reserved-key override (priv-esc guard) | Exists clearly | `session-do.ts:26-33,1483-1496` |
| Short-lived GitHub App tokens | Exists clearly | `session-do.ts:1419-1438`, `manager.py:249-268` |
| Shared LLM keys = fallback only | Exists clearly | `manager.py:124-148,330-340` |
| **Model proxy / run-scoped token** | **Not present** | grep empty; BYOK direct passthrough `bridge.py:43-52` |
| **JIT bootstrap (`/bootstrap` run contract)** | **Not present** | grep empty |
| **PreferenceProfile + resolution chain** | **Not present** | only `model`/`reasoning_effort` `session-do.ts:88-89` |
| **EnvironmentProfile (pack §05)** | **Not present** | grep `repo_environment*` empty |
| Usage metering as enforcement gate | Implied but missing | `provider_usage` is post-hoc only `session-do.ts:828-860` |
| Global event/log redaction | Exists partially | `redact-snippet.ts` (1 field) + `bridge.py:233-239` |
