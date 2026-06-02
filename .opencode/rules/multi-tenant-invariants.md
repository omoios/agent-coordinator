# Multi-Tenant Isolation — Invariants

Load-bearing. Violating any of these can leak data across tenants. If a change touches
one, stop and re-verify isolation before merging. These distill `CLAUDE.md` into
imperatives — they don't replace it; read it for the "why."

## Identity & routing
- DO IDs are `${organizationId}:${sessionId}` (or `sandbox:${sessionId}` for
  sandbox-only sessions). This gives tenant isolation by construction — one org cannot
  name another org's DO. **Never change the format.**
- `resolveContext()` (`src/lib/resolve-context.ts`) is the ONLY thing that decides which
  `organizationId` a request runs as. Never read the `member` table directly to infer the
  org — call `resolveContext`. It fails closed: an invalid `activeOrganizationId` is
  rejected, never silently downgraded.

## Secret injection — `buildSandboxEnvVars()` in `src/do/session-do.ts`
- System vars override user secrets for the keys in `RESERVED_SYSTEM_KEYS`
  (`SANDBOX_ID`, `CONTROL_PLANE_URL`, `SANDBOX_AUTH_TOKEN`, `REPO_OWNER`, `REPO_NAME`,
  `PYTHONUNBUFFERED`). **Do not reorder this merge** — letting user secrets land last
  re-opens a privilege-escalation path.
- Secrets are decrypted from D1 and re-derived on every spawn. Never trust a snapshot's
  stale `auth.json` for credentials.

## Encryption — `src/lib/crypto.ts`, `src/lib/secret-repo.ts`
- Per-tenant AES-GCM keys are HKDF-derived from `ENCRYPTION_KEY` + `organizationId`. The
  same plaintext in two orgs produces different ciphertext, and neither org can decrypt
  the other's. **Never** introduce a single shared data key or an org-agnostic derivation.

## Git credentials — `src/lib/github-token-resolver.ts`
- Clone/push always use GitHub App installation tokens. **Never use a user OAuth token**
  for repo I/O.

## Logging
- Structured events log key NAMES, counts, and metadata only — never secret values. The
  logger is pass-through; the redaction contract is enforced at each call site, so keep
  values out of the event payload entirely.
