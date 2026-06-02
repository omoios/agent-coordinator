# Operator runbook — GitHub entitlement & API-key scopes

> **TL;DR for "do I need to deal with this right now?"** No. Entitlement ships
> **OFF by default** (shadow mode). With it off, the app behaves exactly as it
> does today. This doc is here for when you want to turn it on. Skipping it is
> safe.

This is the plain-language operator guide. The deep design is in
`docs/design/security-designs/` — you do **not** need to read that to operate this.

Concrete values for the current deployment (substitute if they change):

| Thing | Value |
|---|---|
| Control plane URL | `https://agent-coordinator.kevin-c73.workers.dev` |
| GitHub App | `omoios-bg-plane` (App ID `3542682`, owned by org `omoios`) |
| App settings page | `https://github.com/organizations/omoios/settings/apps/omoios-bg-plane` |
| Webhook URL | `https://agent-coordinator.kevin-c73.workers.dev/api/webhooks/github` |
| Setup URL | `https://agent-coordinator.kevin-c73.workers.dev/api/github/setup` |

---

## 1. What this is, in one paragraph

"Entitlement" answers one question: **may this tenant (org) run a coding agent
against this repo?** The proof is simple — the tenant must have **installed our
GitHub App (`omoios-bg-plane`) on that repo**. If they installed it, they own/control
the repo, so they're allowed. If they didn't, we refuse to spawn a sandbox or mint
a GitHub token for it. That's the whole idea: *installation = permission.*

Without this, any logged-in org could ask us to run an agent on **any** repo our
App happens to be installed on (including another customer's), and we'd mint a
write-scoped GitHub token for it. Entitlement closes that door.

## 2. Current state (why nothing is enforced yet)

- The feature lives in **PR #9** (`feat/entitlement-and-key-scopes`), not yet merged.
- It runs in **shadow mode** by default. In shadow mode the control plane *computes*
  whether a repo is entitled and writes an `entitlement.denied` audit row when it
  isn't — but it **still allows the run**. Nothing is blocked.
- It only starts blocking when you set the env var `ENTITLEMENT_ENFORCE=enforce`.

So: merging PR #9 is safe and changes no behavior. Enforcement is a separate,
deliberate flip.

## 3. The mental model (so the pieces make sense)

```
Tenant admin installs the GitHub App on their repos
   → GitHub redirects them (still logged in) to our Setup URL
   → we record: "org X is bound to installation N, which covers repos A, B, C"
                 (rows in github_installation + installation_repository)

Later, that org starts an agent run on repo A
   → we check: does org X have an installation covering repo A?  ✅
   → we mint the GitHub token via org X's OWN installation (not a guess)
   → sandbox runs

A different org tries to run on repo A
   → no installation of theirs covers it  ❌  → refused (in enforce mode)
```

A background webhook keeps the repo list fresh when repos are added/removed from
an installation. The **initial** repo list is captured at install time by the
Setup URL, so binding works even before the webhook is wired.

## 4. One-time GitHub App configuration

All on the app settings page above. Most of this is already done — checkboxes noted.

1. **Where can this App be installed?** → `Any account`. ✅ (already set — lets you
   install it on test orgs, not just `omoios`.)
2. **Webhook → Active** ✅, **URL** = the Webhook URL above, **Secret** = a value you
   generate with `openssl rand -hex 32`. ✅ (secret already set). The same value must
   be put in the worker: `wrangler secret put GITHUB_WEBHOOK_SECRET`.
3. **Setup URL** = the Setup URL above, and check **"Redirect on update."** ← verify
   this; if it's blank, installs won't bind and entitlement will read "not
   entitled" for everyone.
4. **Subscribe to events** → `Installation` and `Installation repositories`.
   *(Optional / non-urgent — GitHub delivers installation lifecycle events to the
   webhook automatically, and the initial repo list is captured by the Setup URL.
   You can tick these anytime with no re-install.)*
5. **Repository permissions** the token needs: Contents (read & write),
   Pull requests (read & write), Metadata (read).

> Changing **events** is instant and needs no re-install. Changing **permissions**
> flags every installation for an org-owner to re-approve — so do permission
> changes deliberately.

## 5. Install on an org & create the binding

1. Go to `https://github.com/apps/omoios-bg-plane/installations/new`.
2. Pick the target org (you must be an **owner** of it — you own `omoios`,
   `rltools`, `autoworkz`; you're only a *member* of `UsicTeamInc`/`makerkit`, which
   would need their owner's approval).
3. Choose **All repositories** or **Only select repositories** → Install.
4. GitHub redirects you to the Setup URL **while you're logged into the control
   plane**. Whatever org is *active in your control-plane session at that moment*
   is the org the installation binds to. Make sure you're in the right tenant.
5. Done — a `github_installation` row now binds that org, and (for "select repos")
   `installation_repository` rows list the covered repos.

## 6. Test it (still in shadow mode)

1. Create a session against an **entitled** repo → succeeds, no `entitlement.denied`
   audit row. The per-session DO receives the bound `installation_id`.
2. Create a session against a **non-entitled** repo → in shadow mode it still
   succeeds (201), but an `entitlement.denied` row appears in the audit log. That
   row is your signal the gate *would* have blocked it.
3. Check the audit log (`GET /api/audit`, owner-only) or query the `audit_log`
   table for `action = 'entitlement.denied'`.

## 7. Turn enforcement ON (and OFF)

- **On:** set `ENTITLEMENT_ENFORCE=enforce` (wrangler var or
  `wrangler secret put`), redeploy. Now non-entitled repos get a **403** at session
  creation, and the sandbox spawn re-checks and refuses too.
- **Off / rollback:** unset it (or set anything other than `enforce`) and redeploy
  → back to shadow (log-only). Fully reversible.
- ⚠️ **Before flipping on:** make sure the tenants you care about have installed +
  bound, or their repo sessions will start 403-ing. Watch the `entitlement.denied`
  audit rows in shadow first — they tell you who would break.

## 8. Troubleshooting (the things that actually bite)

| Symptom | Cause / fix |
|---|---|
| Installed the app but entitlement still says "not entitled" | The **Setup URL** never fired → no binding row. Verify Setup URL is set + "Redirect on update" on. Re-visit the install/"Configure" page to re-trigger. |
| Install button greyed out / can't install on an org | You're not an **owner** of that org (or the org requires owner approval). Use an org you own. |
| Binding landed on the wrong tenant | The Setup redirect binds to your **active control-plane org** at that moment. Switch to the right org and re-run setup. |
| 409 on setup | That installation is already bound to a **different** org. By design — one installation → one org. Unbind/transfer deliberately. |
| Webhook deliveries failing (App → Advanced → Recent Deliveries) | `GITHUB_WEBHOOK_SECRET` mismatch between the App and the worker, or wrong Webhook URL. They must byte-match. |
| Testing against `localhost` | The Setup **redirect** works (browser → localhost), so binding happens; but the **webhook** (GitHub → your server) can't reach localhost without a tunnel (`cloudflared`/`ngrok`). Use the deployed worker, or tunnel. |

---

## Appendix: API-key scopes (shipped in the same PR)

Separate, lower-drama feature. Two behavior changes to be aware of:

- **Self-minted keys are now least-privilege by default.** `POST /api/me/api-key`
  with no `scopes` grants only `sessions:read/write/stop/connect` — **not**
  `secrets:*`, `audit:read`, or `keys:mint`. Pass `scopes: [...]` to widen.
- **Keys now default to a 90-day expiry** (was: never). Pass `expiresIn` (seconds,
  max 365 days) to override; `expiresIn: null` = never-expire.
- **Existing keys are unaffected.** Any key with no stored scopes (all current keys,
  and any minted via the Better Auth client route) is grandfathered to full access.
  Scope enforcement only applies to new server-minted scoped keys.

Scopes are stored in the existing `apikey.permissions` column — no migration, no
config. There's nothing to turn on; it's active and backward-compatible.
