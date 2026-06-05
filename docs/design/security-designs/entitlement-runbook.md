# Entitlement Enforcement — Operational Runbook

> **Status:** Proposed design — designed but not current reality. See the paired plan in `.sisyphus/plans/` and the live `docs/gaps-and-issues/` catalog for what is actually built.

> Companion to `github-entitlement.md` (the design). This is the **operational
> guide**: how the GitHub App, OAuth, and `ENTITLEMENT_ENFORCE` fit together, how
> to roll enforcement out start-to-finish, and how to diagnose/fix the
> **App ID mismatch**. Current prod state at time of writing: deployed in
> `shadow` mode; not yet installed on any org.

---

## 1. Mental model — three independent layers

Your single GitHub App ("**OmoiOS - Local**", client_id `Ov23lin1294IImhbsPHk`)
provides three *different* mechanisms. Confusing them is the usual source of pain.

| Layer | Question it answers | Mechanism | Token/artifact |
|---|---|---|---|
| **A. OAuth** | *Who is this human?* | `client_id` + `client_secret`, Callback URL `/api/auth/callback/github`, via Better Auth | a **user** access token → a login session |
| **B. App installation** | *What repos may the App touch, and tell me when that changes* | `App ID` + **private key** → App JWT → installation token; Webhook URL | an **installation** token (clone/push/PR on granted repos) |
| **C. Entitlement enforcement** | *Is THIS tenant allowed to use THIS repo?* | your D1 tables `github_installation` + `installation_repository`; `ENTITLEMENT_ENFORCE` flag | none — it's a gate |

- **OAuth ≠ entitlement.** OAuth is *identity*. Entitlement is *multi-tenant
  authorization* built on installation data.
- The **only** place they intersect: the **Setup** step (§4) is cookie-authed, so
  the admin must be **logged in** (via OAuth or any session) for the backend to
  know *which org* to bind the installation to.

---

## 2. Configuration map (what lives where)

### Worker config — `wrangler.jsonc` `vars` (plaintext, committed)
| Var | Value | Purpose |
|---|---|---|
| `GITHUB_CLIENT_ID` | `Ov23lin1294IImhbsPHk` | OAuth (layer A) |
| `GITHUB_APP_ID` | **the App ID** (see §3 — currently suspect) | App JWT `iss` (layer B) |
| `ENTITLEMENT_ENFORCE` | `shadow` \| `enforce` | the gate (layer C); absent ⇒ `shadow` |

### Worker secrets — `wrangler secret put` (encrypted, never in a file)
| Secret | Purpose |
|---|---|
| `GITHUB_CLIENT_SECRET` | OAuth (layer A) |
| `GITHUB_APP_PRIVATE_KEY` | App JWT signing (layer B) — PEM |
| `GITHUB_WEBHOOK_SECRET` | HMAC-verify inbound webhooks (layer B) |

> ⚠️ `GITHUB_WEBHOOK_SECRET` must be a **secret**, never a `vars` entry. A prior
> deploy accidentally shipped it as a plaintext var; if you see it in
> `wrangler.jsonc`, remove it and `wrangler secret put` it instead.

### GitHub App settings (github.com → App "OmoiOS - Local")
| Field | Value |
|---|---|
| **Callback URL** | `https://<host>/api/auth/callback/github` (layer A) |
| **Setup URL** | `https://<host>/api/github/setup` (layer C binding) |
| **Webhook URL** | `https://<host>/api/webhooks/github` (layer B events) |
| **Webhook secret** | must equal the worker's `GITHUB_WEBHOOK_SECRET` |
| **Repo permissions** | Contents R/W, Pull requests R/W, Metadata (+ Workflows if pushing workflow files) |
| **Subscribe to events** | none to check — `installation` / `installation_repositories` are delivered automatically |
| **Where installable** | "Any account" for multi-tenant; "Only this account" for solo testing |

`<host>` is `BETTER_AUTH_URL` / `CONTROL_PLANE_URL` (currently
`agent-coordinator.kevin-c73.workers.dev`).

### Code touchpoints
- App JWT minting (`iss = GITHUB_APP_ID`): `src/lib/github-token-resolver.ts:77`
- Setup binding: `src/index.ts` `GET /api/github/setup`
- Webhook sync: `src/index.ts` `POST /api/webhooks/github` + `src/lib/github-webhook.ts`
- Entitlement check: `src/lib/repo-entitlement.ts` `isRepoEntitled()`
- Enforce branch: `src/index.ts` session-create (`ENTITLEMENT_ENFORCE === "enforce"`)
- Audit actions: `src/lib/audit.ts` (`installation.*`, `entitlement.*`)

---

## 3. Fixing the App ID mismatch

### The problem
`wrangler.jsonc` has `GITHUB_APP_ID = "3542682"`, but the app's settings page may
show a different App ID (e.g. `3288515`). The `client_id` (`Ov23li…`) is verified
to belong to **OmoiOS - Local**; the **App ID must belong to the same app**.

### Why it breaks things (the symptom)
`GITHUB_APP_ID` is the JWT issuer (`iss`). If it's wrong, the App JWT is signed
for the wrong app and **GitHub rejects every App-authenticated call**:
- **Setup fails**: `getInstallation()` gets 401 → `/api/github/setup` returns
  **`404 "installation not found or not owned by this app"`** even though the
  user just installed it.
- **Token minting fails**: spawns can't get an installation token → repo
  clone/push fails.
- OAuth login (layer A) still works, which is why the breakage is confusing — it's
  *only* the App (layer B/C) paths that fail.

### Step 1 — find the truth (read the settings page)
On **OmoiOS - Local** → General/Settings, record verbatim:
- **App ID** (an integer)
- **Client ID** (must be `Ov23lin1294IImhbsPHk` — confirms it's the same app)

Whatever **App ID** is shown there is correct. If it's not `3542682`, the config
is wrong.

### Step 2 — verify the App ID actually pairs with the private key
Prove the App ID + `GITHUB_APP_PRIVATE_KEY` authenticate as OmoiOS - Local. With
the PEM available locally, mint a JWT and call `/app`:

```js
// node: APP_ID and the PEM (GITHUB_APP_PRIVATE_KEY) as inputs
import crypto from "node:crypto";
const now = Math.floor(Date.now()/1000);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const unsigned = `${b64({alg:"RS256",typ:"JWT"})}.${b64({iat:now-60,exp:now+540,iss:APP_ID})}`;
const sig = crypto.sign("RSA-SHA256", Buffer.from(unsigned), PEM).toString("base64url");
const jwt = `${unsigned}.${sig}`;
const r = await fetch("https://api.github.com/app", {
  headers: { Authorization:`Bearer ${jwt}`, Accept:"application/vnd.github+json", "User-Agent":"agent-coordinator" },
});
console.log(r.status, await r.json()); // expect 200; body.slug/name = "OmoiOS - Local", body.client_id = Ov23li…
```

- **200** with matching `client_id`/`slug` ⇒ that App ID is correct.
- **401** ⇒ wrong App ID (or wrong key for that app).

> The private key is only in the worker secret store (not readable back). To run
> the check locally you need the PEM from wherever it was originally generated, or
> add a temporary authenticated diagnostic route to the worker.

### Step 3 — fix and redeploy (only if App ID was wrong)
```bash
# edit wrangler.jsonc: "GITHUB_APP_ID": "<correct id>"
npx wrangler deploy
```
`GITHUB_APP_ID` is a non-secret feature/config value → it belongs in `vars`.
Commit the change to `main` (one-line PR) so a clean deploy stays correct.

### Step 4 — confirm
Re-run Step 2 against the deployed value, or complete an install (§4) and confirm
`/api/github/setup` redirects (not 404) and an `installation.linked` audit row
appears.

---

## 4. Running `ENTITLEMENT_ENFORCE` start to finish

Enforcement is the *last* thing you turn on. Order matters: enforcing before any
installation is bound fail-closes **every** repo session.

### Phase 0 — App + secrets configured (one-time)
- [ ] GitHub App URLs set (Callback, **Setup**, Webhook) — §2
- [ ] Repo permissions set; events left unchecked
- [ ] `GITHUB_APP_ID` correct (§3) and paired with the private key
- [ ] Secrets present: `wrangler secret list` shows `GITHUB_APP_PRIVATE_KEY`,
      `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`
- [ ] App webhook secret == worker `GITHUB_WEBHOOK_SECRET`

### Phase 1 — deploy in shadow
- [ ] `wrangler.jsonc` has `"ENTITLEMENT_ENFORCE": "shadow"`
- [ ] D1 migrated (entitlement tables exist):
      `npx wrangler d1 migrations apply DB --remote`
- [ ] `npx wrangler deploy`
- [ ] Smoke: `/health`→200, `/api/github/setup`→401 (unauth), `/api/webhooks/github`→401 (no sig)

In shadow, a session for a non-entitled repo is **allowed** but logs
`entitlement.shadow_allow` and writes an `entitlement.denied` audit row with
`metadata.enforced=false`. Nothing is blocked yet.

### Phase 2 — bind installations (per tenant org; human step)
1. Org admin **installs the App** on their org (must be **signed into the control
   plane** in the same browser so the session resolves their org).
2. GitHub redirects to `/api/github/setup?installation_id=…` which:
   - mints an App JWT, calls `getInstallation()` (success ⇒ the App owns it),
   - **409s** if the installation is already bound to a *different* org
     (`installation.relink_blocked` audit — anti-hijack),
   - upserts the `github_installation` row, materializes `installation_repository`
     rows for `selected` installs,
   - writes `installation.linked` and redirects to `BETTER_AUTH_URL`.
3. The webhook keeps it fresh: `installation` / `installation_repositories` events
   add/remove/suspend rows over time.

Verify the binding:
```bash
npx wrangler d1 execute DB --remote --command \
 "SELECT organization_id, installation_id, account_login, repository_selection, suspended_at FROM github_installation;"
npx wrangler d1 execute DB --remote --command \
 "SELECT installation_id, repo_owner, repo_name FROM installation_repository;"
```

### Phase 3 — soak in shadow, confirm no false denials
Have tenants create real sessions against their installed repos, then inspect the
shadow signal (these are repos that *would* be denied under enforce):
```bash
npx wrangler d1 execute DB --remote --command \
 "SELECT organization_id, target_id, metadata, created_at FROM audit_log \
  WHERE action='entitlement.denied' ORDER BY created_at DESC LIMIT 50;"
```
- Rows here for **legitimately-installed** repos ⇒ a binding gap (installation not
  linked, suspended, or `selected` repo not materialized). **Fix before enforcing.**
- No rows (or only genuinely-unauthorized attempts) ⇒ safe to enforce.

### Phase 4 — flip to enforce
```bash
# wrangler.jsonc: "ENTITLEMENT_ENFORCE": "enforce"
npx wrangler deploy
```
Now a session for a non-entitled repo gets a hard **error** at create time
(`entitlement.denied` with `metadata.enforced=true`), and the cross-tenant
write-token path is closed: tokens are only minted from the requesting org's own
`installationId`.

Commit the flag change to `main`.

### Rollback
Set `ENTITLEMENT_ENFORCE` back to `"shadow"` (or remove it) and `wrangler deploy`.
Instant, non-destructive — no data changes.

---

## 5. How enforcement actually decides (per session)

At `POST /api/sessions` with a repo (`src/index.ts`):
1. `isRepoEntitled(db, orgId, owner, name)` (`repo-entitlement.ts`):
   - the org has a **non-suspended** installation AND
   - that installation is `repository_selection='all'` with `account_login===owner`, **or**
   - an `installation_repository` row matches `(installation_id, owner, name)`.
2. **Allowed** → thread `installationId` into the DO; the token is minted from
   *that* installation (never an arbitrary repo). Re-checked at spawn (defense in depth).
3. **Not allowed** → audit `entitlement.denied`; if `enforce` → reject; if `shadow`
   → `log.warn("entitlement.shadow_allow")` and continue.

### Audit / log vocabulary
| Signal | Where | Meaning |
|---|---|---|
| `installation.linked` | audit_log | Setup bound an installation to an org |
| `installation.relink_blocked` | audit_log | 409 — cross-org relink attempt |
| `installation.removed` / `.suspended` | audit_log | webhook lifecycle |
| `entitlement.denied` | audit_log | would-be/actual denial (`metadata.enforced` tells which) |
| `entitlement.allowed` | audit_log | explicit allow |
| `entitlement.shadow_allow` | worker logs | shadow let a non-entitled repo through |

---

## 6. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Setup → `404 not found or not owned by this app` | **wrong `GITHUB_APP_ID`** (App JWT rejected) | §3 |
| Setup → `409 already linked to another organization` | installation bound to a different org | unbind there, or use the correct org |
| Setup → `400 installation_id required` | hit the URL directly, not via GitHub's install redirect | install from GitHub, let it redirect |
| Setup → `403 must be completed in a browser` | called with an API key | use a cookie/browser session |
| Setup → `500 GitHub App is not configured` | missing `GITHUB_APP_ID` or `GITHUB_APP_PRIVATE_KEY` | set them |
| Webhook → `401` for real GitHub deliveries | App webhook secret ≠ worker `GITHUB_WEBHOOK_SECRET` | re-`secret put` to match |
| Webhook → `503 webhook not configured` | `GITHUB_WEBHOOK_SECRET` missing on worker | `wrangler secret put` |
| **All** repo sessions denied right after enabling | flipped `enforce` before installs were bound | back to `shadow`; bind first (§4 Phase 2) |
| Installed repo still denied under enforce | `selected` repo not materialized / install suspended | re-run Setup or check the webhook synced `installation_repository` |
| Login works but repos fail | OAuth ok, App (layer B) broken — usually wrong App ID | §3 |

---

## 7. Quick reference — the one-paragraph version

OAuth logs the human in (`client_id`+secret, `/api/auth/callback/github`). The App
**installation** grants repo access and sends events (`App ID`+private key,
webhook). **Entitlement** records which org installed which repos (via the
cookie-authed Setup URL + webhook) and, when `ENTITLEMENT_ENFORCE=enforce`, only
lets an org run agents on repos it actually installed — minting tokens from that
org's own installation. Roll it out shadow → bind installs → confirm no false
`entitlement.denied` → flip enforce. The App ID must match the app the `client_id`
belongs to, or every App-authenticated call (Setup, token minting) 401s.
