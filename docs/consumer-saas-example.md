# Consumer SaaS Reference Design — multi-tenant email agent

> **Purpose.** agent-coordinator is a hosted agent SDK — Claude Agent SDK /
> OpenCode SDK in the cloud. This document is a **reference design for a
> downstream SaaS** that consumes agent-coordinator. It serves two needs:
>
> 1. A worked example for whoever is going to build a consumer app on top
>    of this SDK (the email-agent product is the running example, but the
>    pattern is general).
> 2. An **SDK fitness checklist** — does agent-coordinator's current API
>    surface support what a real consumer needs? See the status table
>    below; anything in the "To add" column is a gap to close *before*
>    the consumer SaaS can be built cleanly.
>
> The consumer SaaS itself lives in a different codebase. Nothing in this
> document should be implemented inside agent-coordinator unless it
> appears in the "To add" column.

## Status of the agent-coordinator side

| Capability | Status | Reference |
|------------|--------|-----------|
| Multi-tenant orgs | Done | Better Auth `organization` plugin in `src/lib/auth.ts` |
| Service-to-service auth | Done | `apiKey` plugin + `x-api-key` path in `src/index.ts` `requireAuth` |
| Session create + spawn | Done | `POST /api/sessions`, `POST /api/sessions/:id/start` |
| Message queue + event log | Done | `src/do/session-do.ts` `messages` and `events` tables |
| Per-tenant encrypted secrets | Done | `tenant_secret` table + `src/lib/secret-repo.ts` |
| Sandbox env-var injection | Done | `src/do/session-do.ts:1079-1103` |
| **Mailbox registry** | **To add** | New table + 3 routes |
| **Agent config defaults** | **To add** | New table + 2 routes |
| **Cross-mailbox session isolation** | **To add** | `mailbox_id` column on `session_index` |

## Entity hierarchy

```
Email-Agent SaaS                       agent-coordinator
─────────────────────────────────────────────────────────────
Customer (a business)            ←→    Better Auth org
  │
  ├── members (their employees)  ←→    org members
  ├── mailboxes (support@…)            [mailbox table — new]
  ├── contacts (their CRM rows)        [tools or contact_profile]
  ├── credentials (CRM/KB keys)        [tenant_secret — exists]
  └── agent_config (repo, model)       [agent_config table — new]
            │
            └── sessions (1 per contact thread)  ←→  Durable Object
                  │
                  └── messages + events            [exists]
```

Three "people" concepts that are easy to confuse — keep them strictly separate:

| Concept | Who | Where they live | In agent-coordinator? |
|---------|-----|-----------------|------------------------|
| **Member** | An employee at the customer business who logs into your SaaS | Better Auth `user` + `member` | Yes |
| **Mailbox** | An email address the customer connected (`support@acme.com`) | New `mailbox` table per org | Yes (new) |
| **Contact** | A person the customer is having a conversation with (`kevin@…`) | The customer's CRM, or your contact table | Optional |

A customer business has many members and many mailboxes. A mailbox has many contact threads. A thread maps 1:1 to an agent-coordinator session.

## Two-codebase split

**agent-coordinator** (the agent runtime — already exists) owns:
- Org / auth / api-keys
- Sessions, messages, events
- Mailbox + agent_config registries (small additions)
- Tenant-secret encrypted vault
- Sandbox lifecycle and OpenCode harness inside Modal

**Email-Agent App** (new SaaS — to build) owns:
- Customer-facing UI (signup, mailbox connect, CRM connect, dashboard)
- Inbound mail webhook handler (Postmark / Resend / Cloudflare Email Workers)
- Outbound email send
- The mapping `(mailbox, sender) → sessionId`
- Customer onboarding orchestration (mints an api-key per customer, stores it)

The Email-Agent App calls agent-coordinator with the customer's api-key on every operation. **That single header carries the tenant identity** — no other tenant-routing mechanism is needed.

## Onboarding flow (per customer)

```
1.  Customer signs up via Email-Agent SaaS UI
        ↓
2.  SaaS POST /api/auth/sign-up/email
        → creates user + auto-creates personal org in agent-coordinator
        ↓
3.  SaaS POST /api/auth/api-key/create
        body: { name: "<customer-name>", metadata: { organizationId: <orgId> } }
        → returns long-lived key
        SaaS stores: customers(id, agent_coordinator_org_id, api_key_encrypted)
        ↓
4.  Customer connects CRM in UI
        SaaS PUT /api/secrets/CRM_API_KEY     (with x-api-key)
        SaaS PUT /api/secrets/CRM_BASE_URL    (with x-api-key)
        ↓
5.  Customer connects KB in UI
        SaaS PUT /api/secrets/PINECONE_API_KEY
        SaaS PUT /api/secrets/PINECONE_INDEX
        ↓
6.  Customer picks an agent template (or uploads custom repo)
        SaaS PUT /api/agent-config
          { repo_owner, repo_name, base_branch, model }
        ↓
7.  Customer connects a mailbox
        SaaS POST /api/mailboxes
          { address, provider: "postmark" | "resend" | …, credentials_secret_id }
        SaaS configures the provider's webhook to point at its inbound endpoint
        ↓
8.  Done. Emails to that mailbox now route to that customer's agent.
```

After onboarding, the SaaS holds **one row per customer**:
```
customer_id │ ac_org_id │ ac_api_key (enc) │ created_at
```
That row is the only thing it needs to talk to agent-coordinator on that customer's behalf.

## Per-email request lifecycle

```
[Email arrives at customer's connected mailbox]
                    ↓
       [Provider webhook → Email-Agent App]
                    ↓
   ┌──────────────────────────────────────────┐
   │ 1. Identify mailbox → look up customer   │
   │ 2. Load customer's agent-coord api-key   │
   │ 3. Identify sender, fetch CRM profile    │
   │ 4. Find or create sessionId for          │
   │    (mailbox, sender, threadId)           │
   └──────────────────────────────────────────┘
                    ↓
   POST /api/sessions/:id/messages
   x-api-key: <customer's key>
   { author_id: sender, content: email_body + profile }
                    ↓
       [agent-coordinator]
   ┌──────────────────────────────────────────┐
   │ requireAuth → resolves to customer's org │
   │ SessionDO loads tenant_secrets           │
   │ Modal sandbox spawns with                │
   │   CRM_API_KEY, PINECONE_KEY env vars     │
   │ OpenCode harness runs the agent          │
   │ Agent calls customer's CRM, KB, etc.     │
   │ Streams token / tool_call / step_finish  │
   │ Emits execution_complete                 │
   └──────────────────────────────────────────┘
                    ↓
   GET /api/sessions/:id/messages/:mid/events
                    ↓
       [Email-Agent App]
   ┌──────────────────────────────────────────┐
   │ Concatenate token events → reply text    │
   │ Send reply via outbound email layer      │
   │ Update thread state in own DB            │
   └──────────────────────────────────────────┘
```

The api-key is the single tenant boundary. Every call from the SaaS includes one. agent-coordinator's `requireAuth` already pins it to a specific org. **There is no "master key that can address any tenant"** — that anti-pattern would let a SaaS bug leak data between customers.

## New surface in agent-coordinator

Two tables in `src/db/app-schema.ts`:

```ts
mailbox (
  id              text PRIMARY KEY,
  organization_id text NOT NULL → organization.id,
  address         text NOT NULL,           -- e.g. "support@acme.com"
  provider        text NOT NULL,           -- "postmark" | "resend" | "imap" | "cf-email-workers"
  config          text,                    -- JSON blob — provider-specific (e.g. webhook secret)
  enabled         integer DEFAULT 1,
  created_at      integer NOT NULL,
  updated_at      integer NOT NULL,
  UNIQUE (organization_id, address)
)

agent_config (
  organization_id     text PRIMARY KEY → organization.id,
  default_repo_owner  text,
  default_repo_name   text,
  default_branch      text DEFAULT 'main',
  default_model       text,
  default_reasoning_effort text,
  system_prompt_addendum text,             -- optional per-tenant prompt customization
  created_at          integer NOT NULL,
  updated_at          integer NOT NULL
)
```

Five routes in `src/index.ts`:

```
GET    /api/mailboxes               → list this org's mailboxes
POST   /api/mailboxes               → create
DELETE /api/mailboxes/:id           → remove

GET    /api/agent-config            → returns this org's defaults (or 404)
PUT    /api/agent-config            → upsert defaults
```

**Why agent_config matters:** with defaults stored per-org, the SaaS calls
`POST /api/sessions { title }` and the worker fills in `repo_owner`, `repo_name`,
`model` from the org's config. The SaaS doesn't have to hardcode them or pass
them on every call — clean separation between "what kind of agent this customer
runs" (set once at onboarding) and "what conversation this is about" (set per
session).

One small additional change: add `mailbox_id text` (nullable, FK) to
`session_index`. This binds a session to the mailbox it was opened from, so
queries like "show me all of `support@`'s threads" become trivial and
cross-mailbox traffic can't accidentally mix.

## Session keying — the design choice

Three options for `(mailbox, sender, threadId) → sessionId`:

| Strategy | Where it lives | Pros | Cons |
|----------|---------------|------|------|
| **App-side mapping** | SaaS DB: `email_thread(tenant_id, mailbox_id, sender, thread_id, agent_session_id)` | Zero changes to agent-coordinator; flexible thread-merging logic | App owns more state |
| **Deterministic ID** | `sessionId = uuidv5(orgId + sender + threadId, namespace)`, then UPSERT | Stateless lookups | Session creation isn't idempotent today — needs a `find_or_create` route |
| **External key on session** | New column `external_key text UNIQUE per org` on `session_index` | Clean find-or-create | Schema migration |

**Recommendation: app-side mapping.** It's the natural place for "I've seen this thread before" logic, doesn't constrain agent-coordinator, and keeps the agent runtime focused on running the agent. The SaaS owns the thread → session mapping; agent-coordinator stays oblivious to email semantics.

## Security boundaries

| Boundary | Enforced by | What it stops |
|----------|------------|---------------|
| Cross-tenant data | api-key's `metadata.organizationId` + every route's `organizationId` filter | Tenant A reading tenant B's sessions/secrets/mailboxes |
| Cross-mailbox within tenant | `mailbox_id` FK on `session_index` (new) | Mixing `support@` traffic into the `sales@` agent's session history |
| Sandbox tool reach | `tenant_secret` injection only loads *this* org's secrets | Tenant A's agent calling tenant B's CRM |
| Stale memberships | `resolveContext` revalidates org membership per request | Fired employee's leftover session retaining access |
| API-key revocation | Better Auth's `apikey` plugin tracks `enabled` + `expires_at` | Compromised key continuing to work after rotation |

## Open design questions

These need an answer before building, but don't block agent-coordinator changes:

### 1. Per-tenant agent code vs shared template

Does each customer get their own GitHub repo (full customization) or do you maintain one "email-agent" repo all tenants share?

- **Shared:** faster to ship, easier to update, lower per-customer ops cost
- **Per-tenant:** what enterprises will pay for, customers can fork
- **Hybrid:** ship one default, let customers override `agent_config.default_repo_*`

Recommendation: ship shared first; add per-tenant repo as a paid tier later. `agent_config` already supports both shapes — no agent-coordinator change needed to switch later.

### 2. Where does CRM data live?

Three plays:
- **(a)** Agent calls customer's CRM directly via injected API key. Zero data duplication, but every prompt is one or more network round-trips.
- **(b)** Sync customer's CRM into a `contact_profile` table in agent-coordinator. Fast lookups, but you own PII, GDPR/deletion is on you, and stale data risk.
- **(c)** Hybrid: cache last-seen profile in your DB, refresh from CRM on demand.

Recommendation: **(a) to start.** Move to (c) only if latency becomes a problem. Avoid (b) — owning PII for thousands of customers is a regulatory burden you don't need.

### 3. Mailbox provider abstraction

If you support multiple providers (Postmark + Resend + IMAP + Cloudflare Email Workers), define the inbound webhook payload normalization layer **in the Email-Agent App, not in agent-coordinator**. Agent-coordinator should never know what email provider sent the message — it just gets normalized text in `messages.content`.

Internal shape (in the Email-Agent App):

```ts
interface NormalizedInboundEmail {
  provider: 'postmark' | 'resend' | 'imap' | 'cf-email-workers';
  mailbox: string;            // "support@acme.com"
  sender: string;
  threadId?: string;
  subject: string;
  body_text: string;          // always populated; HTML stripped
  body_html?: string;
  attachments: Array<{ filename: string; content_type: string; storage_url: string }>;
  received_at: Date;
  raw_headers: Record<string, string>;
}
```

### 4. Reply latency tolerance

Modal cold-start is several seconds; full agent runs can be 10s+. If a customer expects sub-second auto-replies for FAQs, you'll want a cheap pre-filter:

```
[Email] → [embedding] → [vector similarity to past Q&A]
   │                          │
   │                          ├── high match → return cached reply directly
   │                          └── low match → invoke agent
```

Out of scope for agent-coordinator. Worth deciding before promising customers anything about reply times. Could live as a Cloudflare Worker in front of agent-coordinator.

### 5. Long-running thread memory

DO snapshots after 30 min idle (`session-do.ts:521-535`) and trims to 1000 messages (`session-do.ts:1019`). For a year-old thread, you'll have lost early context.

If full conversation memory matters long-term:
- Periodically condense old messages into a `session_summary` row (DO-side cron, ~weekly)
- The agent's system prompt loads the summary on each spawn
- Trim only after summarizing

This is future work. Most email threads don't need it — by the time you hit 1000 messages, the relationship has evolved enough that early context isn't actionable.

## What to build first

If starting from today's agent-coordinator state:

1. **Stand up the Email-Agent App skeleton** (auth + customer DB + UI shell)
2. **Onboarding flow** end-to-end (steps 1-3 above) — get one real customer's api-key minted and stored
3. **Inbound webhook for one provider** (start with Postmark or CF Email Workers)
4. **Wire the per-email handler** using the existing 7-step pattern (see `test/route.test.ts` "Email service integration — full walkthrough")
5. **Outbound email send** via the same provider
6. **End-to-end test with one mailbox, one customer, one sender** — verify a real email gets a real reply
7. **THEN add to agent-coordinator:** `mailbox` + `agent_config` tables and routes
8. **THEN move agent_config defaults** out of the SaaS and into agent-coordinator

In other words: don't build the multi-tenant infrastructure on the agent-coordinator side until the single-customer happy path works end-to-end. Most of what makes this design "multi-tenant" is already there in agent-coordinator (api-key + org isolation). The new tables are nice-to-haves that smooth onboarding, not blockers for proving the product.

## References (file paths in agent-coordinator)

| What | Path | Purpose |
|------|------|---------|
| Auth + api-key plugin | `src/lib/auth.ts` | createAuth factory; api-key plugin wired |
| Auth middleware | `src/index.ts` `requireAuth` | x-api-key → org resolution |
| Session routes | `src/index.ts` `/api/sessions/*` | create, start, message, events |
| Session DO | `src/do/session-do.ts` | message queue, event log, sandbox lifecycle |
| Sandbox spawn | `src/do/session-do.ts:1107` `spawnSandbox` | Modal call; secret injection |
| Tenant secrets | `src/lib/secret-repo.ts` | encrypted per-org KV |
| Drizzle schemas | `src/db/auth-schema.ts`, `src/db/app-schema.ts` | tables to extend |
| Smoke test (consumer) | `test/route.test.ts` "Email service integration — full walkthrough" | runnable spec for the per-email flow |
