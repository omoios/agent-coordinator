# Decisions for Kevin — sign-off needed before build

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.


Deduped across the three specialist designs. Each has options + a recommendation. These are the choices that actually change the build; everything else follows from them.

## D1. Installation → org binding mechanism
**Question:** What creates the authoritative `installation_id → organizationId` binding? A webhook only tells us the GitHub account, not which of our orgs owns it.
- (a) **GitHub App Setup URL post-install redirect** — cookie-authed browser navigation → `resolveContext` active org → write the binding. Webhook only updates an existing binding.
- (b) Webhook-only — infer org from `sender.login` (async, ambiguous, spoofable).
- (c) Manual `installation_id` entry in a settings form.

**Recommendation: (a)**, with (c) as an audited break-glass (still verified via App JWT). The Setup redirect is synchronous, authenticated, and carries the admin's active org. Matches the pack's `github_installations` table.

## D2. Re-link of an installation already bound to another org
**Question:** Org B's admin hits Setup with an `installation_id` already bound to Org A (numeric IDs are guessable).
- (a) Silently re-bind to the new org.
- (b) **409 + require support/admin action, audited** (`installation.relink_blocked`).

**Recommendation: (b).** Installing the App does not prove the caller owns the GitHub org; silent re-bind would let one tenant steal another's installation.

## D3. `repository_selection = 'all'` installations
**Question:** How do we treat an org that granted the App on "all repositories"?
- (a) **Entitle any repo whose `owner == account_login`** (honestly reflects the GitHub grant).
- (b) Require an explicit per-repo allow row even for 'all'.
- (c) Entitle 'all' but require the dashboard to opt each repo into agent runs.

**Recommendation: (a) for v1**, surfaced clearly in the dashboard; move toward (c) when per-repo run policies exist. (b) would confuse users who deliberately chose "all repos."

## D4. Enforce entitlement at create, at spawn, or both
- (a) Create-only (good DX; `/start` can fire much later after revocation).
- (b) Spawn-only (catches revocation; worse DX; DO lacks clean org context).
- (c) **Both.**

**Recommendation: (c).** Worker is the authoritative create-time gate (synchronous 403, has org context); the DO re-checks D1 at spawn (it has `this.env.DB`) as defense in depth against the create→start gap. This is also what closes the forged-`/start` path.

## D5. Materialize the repo list, or check GitHub live at spawn
- (a) **Materialize via webhooks** + TTL/coverage-miss fallback to one live fetch before denying.
- (b) Live `GET /installation/repositories` on every spawn.

**Recommendation: (a).** Keeps the hot path O(1) D1, decoupled from GitHub availability/rate limits, and self-heals missed webhook deliveries. (b) adds a GitHub round-trip + JWT mint to every run.

## D6. Scope-less (legacy) API keys when scope enforcement flips on
**Question:** Every existing key has `permissions = NULL` (and BA's client create route physically cannot set scopes).
- (a) **Grandfather: NULL = full access**, indefinitely. Enforcement bites only new server-minted scoped keys.
- (b) Grandfather with a deadline, then require re-mint.
- (c) Backfill all existing keys to full scopes, then enforce uniformly.

**Recommendation: (a) now.** Zero breakage, no migration. (c) risks freezing legacy keys at today's resource set when we add new resources later. Revisit (b) if/when we want to retire the "NULL = god key" class — that is a product/security posture call, not a blocker.

## D7. Default scopes for self-minted keys (behavior change)
**Question:** Today `/api/me/api-key` mints unscoped keys.
- (a) Default to full (no change in capability).
- (b) **Default to least-privilege `[sessions:read, sessions:write, sessions:stop, sessions:connect]`** (a dev can create/manage/stream their own runs; no secrets/audit/key-minting).

**Recommendation: (b).** This is the whole point of least-privilege keys. Callers can request a wider/narrower set explicitly. Flag loudly in release notes.

## D8. Default key expiry (behavior change from never-expires)
- (a) Keep `null` (never expires).
- (b) **90 days** (within BA's 365-day max).
- (c) 30 days.

**Recommendation: (b) 90 days**, caller-overridable. Balances rotation hygiene against breaking long-lived server integrations. Pack recommends expiration. Behavior change — call out in release notes.

## D9. Scope taxonomy granularity
- (a) **Coarse:** `sessions:read|write|stop|connect`, `secrets:read|write`, `audit:read`, `keys:mint` (messages/files folded into sessions).
- (b) Fine: separate `messages:*`, `files:*`.

**Recommendation: (a) coarse.** Maps to the dev mental model and to the pack's `agents:runs:*`. Finer scopes are purely additive later — no lock-in.

## D10. Human (cookie/Bearer) sessions vs scopes
- (a) **Full-scope** (skip the scope check for `principalKind=user`), keeping independent resource gates like the audit org-owner check.
- (b) Map org role → scope set.

**Recommendation: (a).** Scopes are a least-privilege mechanism for machine API keys; humans already pass `resolveContext` + per-route role checks. (b) adds complexity with no security gain today.

## D11. Enforcement-flag toggle mechanism
- (i) **wrangler vars/secret + `wrangler deploy`** (simple, ~30s, a deploy).
- (ii) KV-backed flag read per request (instant runtime rollback, tiny read cost).
- (iii) DO-stored flag.

**Recommendation: (i) for Phases 1-2; (ii) KV for the Phase-3 enforce flip** so rollback is instant if denials spike without a redeploy. The per-request KV read is negligible next to the existing auth DB calls.

## D12. Webhook delivery dedup table
- (a) **Rely on idempotent upserts** (no dedup table) for phase 0.
- (b) Add `webhook_delivery(delivery_id PK)` and 200-noop on duplicates.

**Recommendation: (a) now**, (b) as a follow-up. All webhook writes are `ON CONFLICT DO UPDATE` / delete-by-id, so re-delivery is already safe; the HMAC over the body prevents forgery.
