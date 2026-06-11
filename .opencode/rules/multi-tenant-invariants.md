# Multi-Tenant Isolation — Invariants

> **Tier: INVARIANT (load-bearing).** Violating any of these can leak data across
> tenants. If a change touches one, stop and re-verify isolation before merging.

**How to read this file.** Each item is a **durable invariant** (what must always be
true — survives the Modal→adapter, D1→Postgres, and secrets-gateway cutovers) followed
by an *As-built (today)* pointer to the code that currently satisfies it. The invariant
is law; the pointer is a convenience that **will change** — never treat the pointer as
the rule. When you swap an adapter, update the pointer, keep the invariant. The "why"
is in `AGENTS.md` and the target shape is the retrospective port registry
(`docs/design/architecture-retrospective/04-port-registry.md`, the Identity/Tenancy,
Secrets, and Observability ports).

## 1. Tenant resolution is single-sourced and fails closed
- Exactly ONE resolver decides which tenant a request runs as. Never infer tenancy by
  reading membership/role tables directly. An invalid/contested active tenant is
  **rejected, never silently downgraded.**
- *As-built:* `resolveContext()` (`src/lib/resolve-context.ts`); the tenant boundary is
  the **organization**. Teams/members are an **authorization** axis, not a tenancy axis
  (§04 Identity & Tenancy port: `resolveTenant` is separate from `authorize`). Do not
  overload the tenant key with roles.

## 2. Tenant isolation is structural in routing
- The per-session coordination actor is addressed by a **tenant-qualified id**, so one
  tenant cannot name another tenant's actor. Isolation is by construction, not by a check.
- *As-built:* DO ID `${organizationId}:${sessionId}` (or `sandbox:${sessionId}` for
  sandbox-only sessions). Changing this format reopens cross-tenant addressing — gate any
  change on the cross-tenant disruption test.
- *Open decision:* if a **team** must ever be hard-isolated from other teams in the same
  org (separate secret sets an org admin can't cross), this id is the decision point. If
  teams are only roles within a tenant, the format holds. (§04 Identity port.)

## 3. System identity is unspoofable by tenant-supplied input
- Where tenant-supplied values and system values merge, **system values win** for the
  reserved keys. A principal receives only what its tenant + authorization allows.
- *As-built:* `buildSandboxEnvVars()` in `src/do/session-do.ts` merges system vars last
  for `RESERVED_SYSTEM_KEYS` (`SANDBOX_ID`, `CONTROL_PLANE_URL`, `SANDBOX_AUTH_TOKEN`,
  `REPO_OWNER`, `REPO_NAME`, `PYTHONUNBUFFERED`). **Do not reorder this merge.**
- *Cutover note:* a Secrets/Identity gateway changes the *mechanism* (per-principal mint,
  not a single env merge). The invariant — reserved/system identity wins; least-privilege
  per principal — is what must survive. (§04 Secrets & Credential port; ADR-0004.)

## 4. Cross-tenant decrypt is impossible by construction
- Per-tenant key derivation: identical plaintext yields different ciphertext per tenant,
  and no tenant can decrypt another's. **Never** a single shared data key or a
  tenant-agnostic derivation. A cross-tenant read must **fail closed.**
- *As-built:* AES-GCM with keys HKDF-derived from `ENCRYPTION_KEY` + tenant id
  (`src/lib/crypto.ts`, `src/lib/secret-repo.ts`). Storage is **Postgres** (`tenant_secret`).

## 5. Credentials are re-derived per spawn, never trusted from a snapshot
- Secrets/credentials are resolved fresh at spawn time. Never reuse a restored snapshot's
  stale `auth.json` (or equivalent) for credentials.

## 6. Repo I/O uses scoped, attributable app credentials — never a user token
- Clone/push use installation-scoped, attributable credentials. **Never a user OAuth
  token** for repo I/O.
- *As-built:* GitHub App installation tokens (`src/lib/github-token-resolver.ts`).

## 7. No secret value enters ANY telemetry channel
- Telemetry carries key **names**, counts, and metadata only — never secret values. This
  applies to **every** channel: structured logs, OTel span attributes/baggage, metrics,
  exception payloads, Sentry events/breadcrumbs. Redaction is enforced at the call site;
  keep values out of the payload entirely.
- This is the **redaction** half of observability. The **completeness** half ("every run
  emits a defined set of spans; absence is a failure") lives in `architectural-rules.md`
  → *Observability is part of the contract*. Apply both when wiring OTel/Sentry.

## Enforced by (not prose — tests)
- Cross-tenant read + marker-propagation faults: `test/integration/disruption.test.ts`.
- Port/fault bijection: `test/ports/conformance-registry.test.ts`.
- After any green pass that touches isolation, **re-introduce a known fault and confirm
  the test goes red** before merging (handoff integrity check).
