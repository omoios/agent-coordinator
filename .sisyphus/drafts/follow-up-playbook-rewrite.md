# Draft: Follow-up Playbook Rewrite

## Status: IN PROGRESS — awaiting user decisions

## Requirements (confirmed)
- 12 iterations reorganized based on 4-agent analysis (codebase, CF DO APIs, Better Auth APIs, Metis gaps)
- Each iteration must answer "Why ship this now?" and "Done when a real user does X"
- Maximum parallelism — iterations that can run simultaneously should
- Fix all technical inaccuracies from original playbook
- Address all 10 Metis findings

## Technical Decisions

### 1. Reordering (Metis + codebase-driven)
**Original**: 1(DO)→2(Email)→3(GitHub)→4(Secrets)→5(Active session)→6(Audit)→7(Roles)→8(Per-key)→9(2FA)→10(Admin)→11(Observability)→12(SCIM/SAML)

**Problems with original order:**
- DO (Iter 1) is premature — no consumer of real-time data yet. Ship it when there IS a consumer.
- Secrets (Iter 4) before roles (Iter 7) is dangerous — no permission model protecting secret access
- Audit should come before real email — you need to track invitation sends
- Active session persistence too small for its own iteration — fold into invitation flow
- Missing foundational work: no input validation, no CORS, no error standardization

**Proposed new order:**
- Wave 0 (Foundation — sequential, blocks everything): Fix D1 transaction bug + Zod validation + CORS + error standardization + request size limits
- Wave 1 (parallel): Audit log ∥ GitHub OAuth
- Wave 2 (sequential): Roles & permissions (blocks secrets and per-key)
- Wave 3 (parallel): Real email ∥ Per-key API permissions ∥ Observability
- Wave 4 (sequential): Per-tenant secrets (requires roles)
- Wave 5 (parallel): API key system ∥ Active session persistence (folded into invitation)
- Wave 6 (conditional): Session DOs — only when there's a concrete consumer
- Wave 7 (on-demand): 2FA ∥ Admin plugin ∥ SCIM/SAML

### 2. Technical Corrections

**Better Auth API fixes:**
- Hook is `afterAcceptInvitation` (NOT "afterAccept"), under `organizationHooks`
- `sendInvitationEmail` is a DIRECT config option on `organization()`, NOT under hooks
- API key plugin is `@better-auth/api-key` — SEPARATE package
- `setActiveOrganization` takes `{ body: { organizationId }, headers }`

**CF DO fixes:**
- Must use `new_sqlite_classes` (not `new_classes`) for SQLite DOs
- Can't use `BEGIN TRANSACTION` — must use `ctx.storage.transaction()` or `transactionSync()`
- WebSocket testing requires `--max-workers=1 --no-isolate`
- No programmatic hibernation trigger in tests — must wait for timeout
- Hibernation attachment limit: 2KB per connection
- `idFromName` doesn't support enumeration — need D1 index for listing DOs per org

**Crypto fixes:**
- AES-GCM fully supported in Workers via crypto.subtle
- IV must be fresh per encryption call (never reuse)
- ENCRYPTION_KEY separate from BETTER_AUTH_SECRET (different rotation cadence)

### 3. Missing Iterations Added (Metis finding #1)
- **Wave 0**: Input validation (Zod), CORS config, error response standardization, request size limits
- **Latent bug fix**: Better Auth defaults `transaction: true` which breaks D1 (D1 doesn't support multi-statement transactions the same way)

### 4. Parallelism Map
```
Wave 0 (foundation): SEQUENTIAL — fixes must land before anything else
Wave 1 (audit + GitHub OAuth): PARALLEL — independent concerns
Wave 2 (roles): SEQUENTIAL — blocks secrets and per-key perms
Wave 3 (email ∥ per-key perms ∥ observability): PARALLEL
Wave 4 (secrets): SEQUENTIAL — requires roles
Wave 5 (API keys ∥ active session): PARALLEL
Wave 6 (DOs): CONDITIONAL — only ship when consumer exists
Wave 7 (2FA ∥ admin ∥ SCIM): ON-DEMAND
```

## Research Findings

### Codebase state (bg_33c4270b)
- Steps 6-9 from original playbook NOT implemented (no API keys, no invitation custom logic, no WebSocket code)
- listByOrg/getById still take raw strings instead of AppContext
- Only 1 custom table (session_index), 7 Better Auth tables
- 45+ tests, all passing

### CF DO APIs (bg_9030c19f)
- SQLite DO confirmed with correct API surface
- Hibernation fully supported with tag-based WebSocket filtering
- 10GB SQLite per DO (paid), 32K WS connections per DO
- Testing has specific constraints (--max-workers=1, no hibernation trigger)

### Better Auth plugins (bg_18e64119)
- Verified exact API signatures for all hooks and methods
- API key plugin is external package
- GitHub OAuth config confirmed
- Invitation email config is direct option, not hook

### Metis gaps (bg_4c0d1fc2)
- 10 critical findings catalogued
- Recommends reordering with foundation work first
- Flags transaction bug as pre-0 priority

## Open Questions (NEED USER INPUT)

1. **D1 Transaction Bug**: Metis flags that Better Auth defaults `transaction: true` which breaks D1. Is this actually biting you in dev/test? If not, may be a non-issue (D1 may handle it). Should we investigate first or just fix preemptively?

2. **DO Timing**: Metis says DOs are premature (no consumer of real-time data). Do you have a concrete plan for when WS clients will connect? If not, should we push DOs to later?

3. **Foundation Wave Scope**: Metis wants Zod + CORS + error standardization + request size limits as Wave 0. Is this too much upfront ceremony? Or do you agree it's needed before adding more routes?

4. **Secrets Before Roles**: Original playbook ships secrets (Iter 4) before roles (Iter 7). Metis says this is dangerous. Do you agree? My reordering puts roles first.

5. **Active Session Persistence**: Original has it as standalone iteration. Metis says fold it into invitation flow (5-line hook). Agree?

6. **Parallelism tolerance**: How comfortable are you with parallel iterations? More parallel = faster but harder to debug when things interact.

## Scope Boundaries
- INCLUDE: Reordering, technical corrections, missing iterations, parallelism
- EXCLUDE: Actual implementation of any iteration (this is a plan rewrite, not code)
- EXCLUDE: Refactoring existing code unless required by an iteration
