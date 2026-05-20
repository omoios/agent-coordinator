# Tenant Isolation Policy

> **One-page contract** for what's physically isolated, what's logically isolated, and what crosses boundaries. The goal is honest: agent-coordinator is *strategically* isolated, not uniformly so. This document pins down where each line sits and what enforces it.

## TL;DR

| Surface | Isolation tier | Enforced by |
|---------|---------------|-------------|
| **Conversation state** (messages, events, artifacts, sandbox lifecycle) | **Physical** | One Durable Object per session; DO ID is `${organizationId}:${sessionId}` |
| **Sandbox filesystem and process** | **Physical** | Modal container boundary; one container per session |
| **Cross-session metadata** (session_index, audit_log, tenant_secret) | **Logical** | Single D1; every query filters `WHERE organization_id = ?` |
| **Identity** (user, account, apikey, member) | **User-scoped** | Identity is *not* owned by an org. Users belong to many orgs via `member`. |

"Limited isolation" means: **a per-conversation blast radius**, **per-tenant row filtering on shared metadata**, and **a deliberately shared identity layer** so one human can move between orgs without dual accounts. Everything below is a precise reading of what that buys and what it doesn't.

## Three tiers, by surface

### Tier A — Physical isolation

These surfaces live in their own storage instance per session. Cross-tenant access is not just unauthorized — it is **unroutable**.

| What | Where | Why isolated |
|------|-------|--------------|
| Agent messages, event log, artifacts | Per-DO SQLite (`src/do/session-do.ts` `initSchema`) | Each DO has its own SQLite, addressable only via DO ID |
| Sandbox lifecycle state (modal_sandbox_id, snapshot_id, auth_token_hash) | Per-DO `sandbox_state` table | Same |
| Sandbox filesystem, processes, network | Modal container | Modal container boundary; container terminated on `stopSandbox` |
| WS client/sandbox connections | Per-DO `ws_client_mapping` table + DO-resident WS objects | A WS is a property of a single DO; cannot cross |
| In-flight execution (currently processing message) | Per-DO row in `messages` | Inherits DO isolation |

**Routing invariant.** Every code path that resolves a DO does so via `${organizationId}:${sessionId}` (see `src/index.ts` `resolveSessionAndDo` and `src/lib/session-repo.ts:9-11`). The worker derives `organizationId` from the authenticated principal — never from client input. The DO ID is opaque to clients; there is no way to "guess" the routing key of another tenant's DO without already holding their `organizationId`, and even then, `idFromName` is one-way.

### Tier B — Logical isolation (row-level)

These tables live in shared D1. Cross-tenant exposure is prevented by **every repo query including an `organization_id` filter**, not by storage separation. Defense in depth: the same `organization_id` is also a FK referencing `organization.id` with `ON DELETE CASCADE`.

| Table | Filtering invariant | Notes |
|-------|---------------------|-------|
| `session_index` | `WHERE organization_id = ?` in every repo method | `src/lib/session-repo.ts` |
| `audit_log` | `WHERE organization_id = ?` | `src/lib/audit.ts`; owner-only read at `src/index.ts /api/audit` |
| `tenant_secret` | `WHERE organization_id = ?` | `src/lib/secret-repo.ts`; values are AES-GCM encrypted at rest |
| `invitation` | `WHERE organization_id = ?` | Better Auth org plugin |

**Filter invariant.** No production code path constructs an `organization_id` from URL params or request bodies. It is always set to `c.get("organizationId")`, which is itself set only inside `requireAuth` after the principal is authenticated. New routes MUST follow this pattern — see the "Review checklist" below.

### Tier C — User-scoped (deliberately cross-org)

These tables describe **identity**, which by design is not owned by a single tenant.

| Table | Why not org-scoped |
|-------|--------------------|
| `user` | A human has one identity across all orgs they belong to |
| `session` (Better Auth) | A cookie session is the human's, not the org's. `activeOrganizationId` is a *pointer*, not a scope. |
| `account` | OAuth account links belong to the human |
| `apikey` | Has `reference_id` (userId) + optional `metadata.organizationId`. The org scope is *applied at verify time* in `requireAuth`. |
| `member` | The bridge table between identity and tenant. Where filters originate. |
| `two_factor_backup_code` | Per-user, like a password |

**Identity invariant.** Authorization queries start at `member.organization_id`. The chain is always: `cookie/api-key → user.id → member.organization_id → tier B filter`. Never `cookie → org_id directly`.

## Tier B implementation guarantees

For any new D1 table that holds tenant-owned data, the policy is:

1. Has a `organization_id text NOT NULL REFERENCES organization(id) ON DELETE CASCADE` column.
2. Has an index on `organization_id` (or a composite starting with `organization_id`).
3. Every read/write goes through a repo function that takes an `AppContext` and includes the org filter; **no raw `db.query` in route handlers**.
4. The repo function name signals scope: `listByOrg`, `getById(id, organizationId)`, `deleteById(ctx, id)` — never `listAll`, never `getByIdAny`.
5. There is a vitest case for cross-org denial (looks for 404, not 403, to avoid leaking existence).

These rules exist precisely because Tier B is logical, not physical — the only thing preventing cross-tenant reads is discipline.

## What crosses boundaries (encrypted)

Some data has to physically leave its strongest isolation tier to be useful. Each crossing has an encryption envelope:

| Data | Crossing | Envelope |
|------|----------|----------|
| `tenant_secret.encrypted_value` | D1 → DO → sandbox env var | AES-GCM, per-row IV + tag; key in `ENCRYPTION_KEY` env. Decrypted in DO before spawn; never logged. |
| `participants.scm_access_token_encrypted` | DO → bridge → git command | AES-GCM. Used only for `git push` invocations and PR REST calls. |
| GitHub App installation token | Worker → DO → bridge → git clone | Short-lived (1 hour) installation token resolved per spawn from `GITHUB_APP_PRIVATE_KEY`. Not persisted. |
| Modal API HMAC | Worker DO → Modal | HMAC-SHA-256 with `MODAL_API_SECRET`; one-shot per call. |

System env keys (`SANDBOX_ID`, `CONTROL_PLANE_URL`, `SANDBOX_AUTH_TOKEN`, `REPO_OWNER`, `REPO_NAME`, `PYTHONUNBUFFERED`) are **reserved**: user-set tenant secrets with these keys are filtered out before sandbox injection (`session-do.ts` `RESERVED_SYSTEM_KEYS`). This stops a malicious tenant from shadowing system identity.

## Threat model — what each tier defends against

| Attack | Tier A | Tier B | Tier C |
|--------|--------|--------|--------|
| Tenant A reads Tenant B's session messages | Blocked (unroutable) | n/a | n/a |
| Tenant A reads Tenant B's secrets | n/a | Blocked if all queries filter (see invariant) | n/a |
| Tenant A runs code in Tenant B's sandbox | Blocked (Modal container) + (DO unroutable) | n/a | n/a |
| Compromised api-key escalates to another org | n/a | n/a | Mitigated: `metadata.organizationId` is verified against `member` row each request |
| Stale membership (user removed from org but holds session) | n/a | n/a | Mitigated: `resolveContext` revalidates membership per request |
| SQL injection in a repo function | n/a | Blocked by Drizzle parameterization | n/a |
| Tenant A reads Tenant B's GitHub OAuth token | Tier A protects `participants` rows; Tier B protects encrypted `account` row via user→member chain | Same | Token is AES-GCM encrypted at rest |
| Logs leak secret values | Mitigated: secret-repo never logs values | Same | n/a |

## Known weak points — deliberate compromises

These are areas where isolation is intentionally weaker. Each has a reason and a guard.

1. **Long-lived WS connections don't revalidate membership mid-stream.** A user removed from an org after opening a WS keeps streaming until the connection drops. *Guard*: WS auth happens at upgrade; for sensitive ops, the worker re-checks org membership per HTTP request. Real-time revocation of an active stream would require explicit DO-side checks per event — not implemented.

2. **`apikey` fallback to "first membership" when `metadata.organizationId` is missing.** Convenient for single-org keys, risky for multi-org users. *Guard*: documented in `consumer-saas-example.md`. Consumers building multi-tenant products SHOULD always set `metadata.organizationId` when minting keys.

3. **Admin role can see across orgs.** Better Auth's `admin` plugin grants global visibility for users with `role = "admin"`. *Guard*: admin assignment is manual, not self-service. The `admin` role is global, not per-org.

4. **One shared `ENCRYPTION_KEY` for all tenant secrets.** Compromise of the worker env compromises all tenants' secrets. *Guard*: secret in Cloudflare's encrypted env var store. Per-tenant KMS would be ideal but is out of scope for the current architecture.

5. **`session.activeOrganizationId` is mutable by the user.** A user can switch their active org via Better Auth. *Guard*: `resolveContext` always validates the active org against `member` rows before trusting it.

6. **Audit log writes are best-effort and can fail silently.** The worker swallows audit errors so a failed audit doesn't block a session create/delete. *Guard*: this is a tradeoff — guaranteed audit would require write-ahead semantics not currently in place. Open issue for sensitive workloads.

## Review checklist (new features)

Before merging any code that adds a persistent table or a new authenticated route:

- [ ] Does this hold tenant-owned data? → Tier B applies: add `organization_id`, index it, repo-wrap it.
- [ ] Does this hold conversation-scoped data? → Push into the DO instead of D1 if possible. Per-DO storage is free isolation.
- [ ] Does this hold identity? → Tier C. Bridge through `member`.
- [ ] Does the route read `organizationId` from request input? → **No.** Always `c.get("organizationId")`.
- [ ] Does the test suite have a cross-org denial case? → Required. Return 404, not 403.
- [ ] Does any new env var or DO config need a `RESERVED_SYSTEM_KEYS` entry? → Check `session-do.ts`.
- [ ] If secrets are involved, is there an encryption envelope? → Use `secret-repo` or document the new envelope here.

## Where to find the enforcement code

| Mechanism | File | Note |
|-----------|------|------|
| Auth → org resolution | `src/index.ts` `requireAuth` | x-api-key, Bearer, cookie all converge here |
| Membership revalidation | `src/lib/resolve-context.ts` | Called by `requireAuth` |
| Per-route org filter | `src/lib/*-repo.ts` | All app-schema repos |
| DO routing key | `src/lib/session-repo.ts:9-11` + `src/index.ts` `resolveSessionAndDo` | `${orgId}:${sessionId}` |
| Secret encryption | `src/lib/secret-repo.ts` + `src/lib/crypto.ts` | AES-GCM |
| Reserved system keys | `src/do/session-do.ts` `RESERVED_SYSTEM_KEYS` | Prevent secret shadowing |
| GitHub App token | `src/lib/github-token-resolver.ts` | Short-lived install token |

## What this document is not

- **Not a compliance certification.** This is engineering policy, not SOC 2 or HIPAA.
- **Not a guarantee against Cloudflare-level breaches.** Cloudflare's substrate (DOs, D1, Workers) is trusted. If that boundary fails, this doc doesn't save you.
- **Not a runtime enforcement.** It is a contract describing what the code *should* do. Drift is detected by code review and the test suite, not by a runtime monitor.

Last reviewed: against commit `HEAD` of agent-coordinator main, against the schema as of `drizzle/0006_add_impersonated_by.sql`.
