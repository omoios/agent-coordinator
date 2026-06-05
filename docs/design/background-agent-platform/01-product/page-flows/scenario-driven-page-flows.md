# Scenario-Driven Page Flows and Browser Testing Precursor

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

> **Implementation reality (2026-06-04) — read before building tests.**
> This document describes the *target* design. The shipped app (`packages/chat`,
> a `@void/react` file-based SPA) currently exposes **15 routes**, not the route
> set named below. Map the doc's routes onto what actually exists before writing
> any Playwright:
>
> | Doc route(s) | Reality |
> |---|---|
> | `/login` | `/signin` |
> | `/dashboard` | none — the app opens on `/` (the chat workspace) |
> | `/workspaces`, `/workspaces/:id` | none |
> | `/agents/library`, `/agents/new`, `/agents/templates/new` | none |
> | `/runs/new` | none — runs start from `/` (chat) or `/start` |
> | `/runs/:id`, `/runs/:id/result` | `/runs/:id/review` only |
> | `/repos/:id/settings/environment` | `/repos/:id/settings` |
> | `/settings/webhooks`, `/api-access/docs` | none |
> | `/settings` (single hub) | split: `/settings/{models,secrets,api-keys,org,usage}` |
>
> **Routes that exist today:** `/`, `/signin`, `/start`, `/account`, `/audit`,
> `/repos`, `/repos/:id/settings`, `/runs`, `/runs/:id/review`,
> `/onboarding/github`, `/settings/{models,secrets,api-keys,org,usage}`.
>
> **Playwright runs in MOCK mode** (`npm run dev` — no backend), which matches
> this doc's own "auth/events mocked" preconditions, is deterministic, and
> carries zero prod/footgun risk. `dev:real` (live control plane + sandbox) is
> for manual testing only. `data-testid` coverage is currently sparse (tool
> cards only); add testids to nav / composer / route views as the suite grows.
>
> The scenario framework, evidence lists, and acceptance-check format below
> remain the source of truth for *what to test* once the matching pages exist.

---

## Background Agent Platform

## 1. Purpose of This Document

This document defines the main page flows for the Background Agent Platform using a scenario-driven structure.

Instead of only listing pages, each flow explains:

```txt
Motivation
→ Story
→ Scenario
→ Feature
→ Behavior
→ Evidence
→ Outcome
→ Exact Page Flow
```

The goal is to understand:

* Why the user is doing something
* What situation caused them to act
* What they are trying to accomplish
* What feature they interact with
* What pages they move through
* What evidence proves the system worked
* What outcome they leave with

This structure also prepares the product for browser testing later with Playwright.

---

# 2. Product Context

The product is a safe, observable, multi-tenant platform for running background agents.

Users can run agents for:

* Themselves
* Their team
* Their company
* A client
* A customer workspace
* An external product through an API

The product is not only about “creating agents.”

The deeper product job is:

> Help users safely delegate work to background agents while preserving control, visibility, review, reuse, and auditability.

---

# 3. Main Product Flow

The broad product flow is:

```txt
Entry
  → Workspace / Scope
  → Configure
  → Validate
  → Spawn Agent
  → Monitor
  → Review Outcome
  → Save / Reuse / API
```

Most page flows are variations of this pattern.

The main pages are:

```txt
/login
/onboarding/github
/dashboard
/workspaces
/workspaces/:workspaceId
/agents/library
/agents/new
/agents/templates/new
/runs/new
/runs/:runId
/runs/:runId/review
/runs/:runId/result
/runs
/repos/:repoId/settings/environment
/settings/secrets
/settings/api-keys
/settings/webhooks
/api-access/docs
/settings
```

---

# 4. Scenario Flow Framework

Each scenario should be described using the following fields.

## 4.1 Motivation

Why is the user here?

This captures the pressure, desire, fear, responsibility, ambition, or urgency behind the action.

Examples:

* “I need to fix CI before the team is blocked.”
* “I need to onboard a messy client repo.”
* “I need to let my team use agents safely.”
* “I need to expose agent spawning through my own product.”
* “I need evidence that the agent did safe, reviewable work.”

## 4.2 Story

The user story connects the user type, action, and desired outcome.

Format:

```txt
As a [type of user],
I want to [do something],
so that [real-world outcome].
```

## 4.3 Scenario

The scenario describes the concrete situation.

Format:

```txt
Given [context],
and [constraints],
when [trigger],
then [expected product response].
```

## 4.4 Feature

The feature is the product capability being used.

Examples:

* Spawn from Template
* Environment Auto-Detect
* Agent Run Cockpit
* Diff Review
* API Key Creation
* Secret Management
* Run History
* Workspace Selector

## 4.5 Behavior

Behavior describes what the product should do.

Examples:

* Validate repo access
* Check missing secrets
* Start sandbox
* Stream logs
* Block risky command
* Request approval
* Open draft PR
* Save reusable template

## 4.6 Evidence

Evidence is what the UI shows to prove the system worked.

Examples:

* Tool calls
* Terminal logs
* Files changed
* Diffs
* Test results
* Approval history
* Cost
* Runtime
* PR link
* Audit trail
* Failure diagnosis
* Environment validation report

## 4.7 Outcome

The outcome is the real-world result the user gets.

Examples:

* A draft PR is ready for review.
* A client repo is understood and documented.
* A reusable workflow is saved.
* A team can safely use approved agent templates.
* A devtool customer can spawn agents through an API.

---

# 5. Main Page Flows

## 5.1 New User Onboarding Flow

### Motivation

The user is curious about the platform but does not yet understand how it works. They need a guided first success.

### Story

```txt
As a new user,
I want a guided first run,
so that I can understand the product without configuring everything manually.
```

### Scenario

```txt
Given a new user with no previous runs,
when they log in for the first time,
then the platform should guide them through GitHub connection, workspace selection, repo selection, and a safe first agent run.
```

### Feature

* GitHub Login
* GitHub App Onboarding
* Workspace Selection
* Starter Template
* Read-Only Agent Run

### Behavior

The product should:

* Prompt the user to sign in.
* Guide them to connect GitHub.
* Help them choose or create a workspace.
* Let them select a repo.
* Recommend a safe read-only starter template.
* Validate access.
* Spawn the first run.
* Show the result clearly.

### Evidence

The UI should show:

* Login success
* GitHub connected
* Repo synced
* Workspace selected
* Template selected
* Validation passed
* Agent run events
* Final result

### Outcome

The user completes one successful guided flow and understands the core product loop.

### Exact Page Flow

```txt
/login
  → /onboarding/github
  → /dashboard
  → First-run checklist
  → Choose workspace
  → Choose repo
  → Select “Analyze repo” template
  → Validate access
  → Spawn read-only agent
  → /runs/:runId
  → /runs/:runId/result
```

---

## 5.2 GitHub Connection Flow

### Motivation

The user needs to give the platform authorized repo access before agents can inspect repos, create branches, run tasks, or open draft PRs.

### Story

```txt
As a user,
I want to connect GitHub,
so that agents can operate on authorized repos.
```

### Scenario

```txt
Given a signed-in user,
when they install the GitHub App,
then the platform should store the installation, sync repos, and let the user select repos for agent runs.
```

### Feature

* GitHub OAuth
* GitHub App Installation
* Repo Sync

### Behavior

The product should:

* Authenticate the user with GitHub OAuth.
* Guide the user to install the GitHub App.
* Receive the GitHub installation callback.
* Store the installation ID.
* Sync available repos.
* Show available repos in the UI.
* Never expose raw GitHub installation tokens to the frontend.

### Evidence

The UI should show:

* GitHub account connected
* GitHub App installed
* Repos synced
* Repo access status
* Installation status

### Outcome

The user has connected repos that agents can operate on through backend-controlled credentials.

### Exact Page Flow

```txt
/login
  → Continue with GitHub
  → /onboarding/github
  → Install GitHub App
  → GitHub redirects back
  → Backend syncs repos
  → User selects repo
  → /dashboard
```

---

## 5.3 Spawn Agent from Template Flow

### Motivation

The user wants to delegate a known task quickly without configuring an agent from scratch.

### Story

```txt
As a user,
I want to spawn an agent from a template,
so that I can quickly run a known workflow.
```

### Scenario

```txt
Given a workspace and connected repo,
when the user selects an approved template,
then the product should collect required inputs, validate constraints, and spawn the agent.
```

### Feature

* Agent Library
* Spawn from Template
* Run Configuration
* Validation
* Live Run Cockpit

### Behavior

The product should:

* Show available templates.
* Explain what each template does.
* Ask for required inputs.
* Confirm workspace and repo scope.
* Check permissions.
* Check environment readiness.
* Check missing secrets.
* Spawn the run.
* Redirect to the live run page.

### Evidence

The UI should show:

* Selected template
* Required inputs
* Workspace scope
* Repo scope
* Permission summary
* Validation status
* Run created
* Live event stream

### Outcome

The user starts a useful agent run with minimal setup.

### Exact Page Flow

```txt
/dashboard
  → /workspaces/:workspaceId
  → /agents/library
  → Select template
  → /runs/new?template=:templateId
  → Choose repo/project/input
  → Set constraints
  → Validate
  → Spawn agent
  → /runs/:runId
```

---

## 5.4 Create Custom Agent Flow

### Motivation

The user has a task that does not fit an existing template.

### Story

```txt
As an advanced user,
I want to configure a custom agent run,
so that I can delegate a specific task with my own constraints.
```

### Scenario

```txt
Given a user with a custom task,
when they create a new agent run,
then the product should guide them through workspace, task, inputs, tools, constraints, environment, and review policy.
```

### Feature

* Create Agent
* Advanced Configuration
* Run Validation

### Behavior

The product should:

* Ask where the agent should run.
* Ask what the task is.
* Ask what inputs the agent needs.
* Let the user choose allowed tools.
* Let the user set constraints.
* Let the user select environment and secrets.
* Validate before spawning.
* Save configuration if requested.

### Evidence

The UI should show:

* Task definition
* Inputs
* Tool permissions
* Disallowed actions
* Environment profile
* Secret requirements
* Budget
* Timeout
* Review policy

### Outcome

The user creates and runs a custom agent safely.

### Exact Page Flow

```txt
/dashboard
  → /agents/new
  → Choose workspace
  → Choose agent type
  → Define task
  → Select inputs
  → Set permissions/constraints
  → Configure environment/secrets
  → Validate
  → Spawn
  → /runs/:runId
```

---

## 5.5 Environment Setup / Repo Readiness Flow

### Motivation

The user wants agents to work reliably on a repo. Before the agent can do real work, the repo needs a verified environment profile.

### Story

```txt
As a repo owner or operator,
I want to validate the repo environment,
so that agents can install, test, build, and run the project reliably.
```

### Scenario

```txt
Given a repo with unknown setup,
when the user runs environment detection,
then the platform should inspect the repo, propose setup commands, validate them in a sandbox, and save an environment profile.
```

### Feature

* Environment Settings
* Auto-Detect Setup
* Environment Validation
* Save Environment Profile

### Behavior

The product should:

* Inspect repo files.
* Detect package manager and framework.
* Suggest install, test, build, and smoke commands.
* Detect likely services and required secrets.
* Run validation in a sandbox.
* Show logs.
* Save a verified environment profile.

### Evidence

The UI should show:

* Detected stack
* Package manager
* Install command
* Test command
* Build command
* Required services
* Required secrets
* Validation logs
* Confidence score
* Last verified commit

### Outcome

The repo becomes agent-ready.

### Exact Page Flow

```txt
/dashboard
  → /workspaces/:workspaceId
  → Select repo
  → /repos/:repoId/settings/environment
  → Auto-detect or manually configure setup
  → Validate install/test/build commands
  → Resolve missing secrets/services
  → Save environment profile
  → Spawn agent
```

### Auto-Detect Version

```txt
/repos/:repoId/settings/environment
  → Click “Auto-detect setup”
  → /runs/:runId
  → Detective inspects repo
  → Setup plan proposed
  → User approves validation
  → Builder validates in sandbox
  → Verifier produces confidence score
  → Save environment profile
```

---

## 5.6 Missing Secrets Flow

### Motivation

The user wants to run an agent, but the environment or provider requires secrets. They need to add secrets safely without exposing them.

### Story

```txt
As a workspace operator,
I want to configure required secrets,
so that agents can run successfully without exposing sensitive values.
```

### Scenario

```txt
Given a run requires a missing secret,
when validation detects the missing secret,
then the product should route the user to add the secret with the correct scope and return them to validation.
```

### Feature

* Secret Management
* Missing Secret Card
* Environment Validation

### Behavior

The product should:

* Detect missing secrets.
* Show which secrets are required.
* Explain why each secret is needed.
* Let user add a secret.
* Let user choose scope.
* Mask the value after creation.
* Return to the original run or environment validation flow.
* Redact secrets from logs.

### Evidence

The UI should show:

* Missing secret name
* Required scope
* Last updated
* Last used
* Validation status
* Redaction confirmation

### Outcome

The user safely unblocks the run.

### Exact Page Flow

```txt
/runs/new
  → Validate
  → Missing secret card appears
  → /settings/secrets/new?required=SECRET_NAME
  → Add secret
  → Choose scope
  → Save
  → Return to environment/run validation
  → Spawn agent
```

---

## 5.7 Live Run / Agent Cockpit Flow

### Motivation

The user delegated work to an agent and needs to understand what it is doing.

### Story

```txt
As an operator,
I want to monitor an agent run live,
so that I can understand progress, intervene if needed, and trust the result.
```

### Scenario

```txt
Given an agent run is active,
when the user opens the run page,
then the product should show messages, tool calls, logs, status, files touched, approvals, cost, and runtime.
```

### Feature

* Agent Run Cockpit
* Event Stream
* Tool Cards
* Terminal Logs
* Approval Cards

### Behavior

The product should:

* Stream events in real time or near-real time.
* Show current status.
* Show agent messages.
* Show tool calls.
* Show terminal output.
* Show files touched.
* Show cost and runtime.
* Let user approve or reject risky actions.
* Let user stop the run.

### Evidence

The UI should show:

* Event timeline
* Tool calls
* Commands
* Logs
* Current step
* Status
* Cost
* Runtime
* Approval requests

### Outcome

The user can supervise the background agent instead of trusting a black box.

### Exact Page Flow

```txt
/runs/:runId
  → Watch agent messages
  → Watch tool calls
  → Watch terminal logs
  → See files touched
  → See cost/status/runtime
  → Approve/reject risky actions
  → Stop run if needed
  → Continue to review/result
```

---

## 5.8 Approval / Risky Action Flow

### Motivation

The user wants to delegate work but not give the agent unchecked authority.

### Story

```txt
As an operator,
I want risky actions to require approval,
so that the agent cannot do dangerous or expensive things without review.
```

### Scenario

```txt
Given an agent attempts a risky action,
when the action requires approval,
then the product should pause the action, show the reason and risk, and let the user approve or reject.
```

### Feature

* Approval Card
* Policy Hook
* Run Pause / Resume

### Behavior

The product should:

* Detect risky action.
* Pause the action.
* Show approval card.
* Explain the command or change.
* Explain the risk.
* Let the user approve or reject.
* Resume or redirect the agent.
* Store the decision in run history.

### Evidence

The UI should show:

* Risky action
* Reason approval is needed
* Command or file change
* Agent explanation
* Approver identity
* Approval timestamp
* Decision

### Outcome

The user keeps control while still delegating work.

### Exact Page Flow

```txt
/runs/:runId
  → Agent attempts risky action
  → Approval card appears
  → User reviews reason, command, files, risk
  → Approve or reject
  → Agent continues or changes path
  → Approval saved to run history
```

---

## 5.9 Diff / PR Review Flow

### Motivation

The user needs evidence before accepting or shipping agent-generated code.

### Story

```txt
As a reviewer,
I want to inspect an agent’s changes,
so that I can decide whether to approve, reject, revise, or open a draft PR.
```

### Scenario

```txt
Given an agent has produced code changes,
when the user opens the review page,
then the product should show the summary, changed files, diff, tests, logs, risk notes, and PR actions.
```

### Feature

* Diff Review
* Test Result Summary
* Draft PR Creation

### Behavior

The product should:

* Show final result summary.
* Show changed files.
* Show diff.
* Show test results.
* Show logs.
* Show risk notes.
* Let user approve, reject, request revision, or open draft PR.

### Evidence

The UI should show:

* Agent summary
* Diff
* Changed files
* Test results
* Terminal logs
* Approval history
* Cost
* Runtime
* PR link if created

### Outcome

The user makes an informed review decision.

### Exact Page Flow

```txt
/runs/:runId
  → Agent completes changes
  → /runs/:runId/review
  → Review summary
  → Review changed files
  → Review diff
  → Review tests/logs
  → Approve / reject / request revision
  → Open draft PR
  → /runs/:runId/result
```

---

## 5.10 Run History / Audit Flow

### Motivation

The user needs traceability, proof of work, cost review, failure investigation, or reuse.

### Story

```txt
As an admin, reviewer, or operator,
I want to review past runs,
so that I can audit work, debug failures, or reuse successful workflows.
```

### Scenario

```txt
Given previous agent runs exist,
when the user opens run history,
then the product should let them filter, inspect, replay, review, or save successful runs as templates.
```

### Feature

* Run History
* Filters
* Event Timeline
* Audit Trail

### Behavior

The product should:

* List runs by workspace.
* Allow filters by repo, user, status, date, and trigger type.
* Open run detail.
* Show event timeline.
* Show evidence.
* Let user re-run or save as template.

### Evidence

The UI should show:

* Run status
* Started by
* Workspace
* Repo
* Duration
* Cost
* Result
* Logs
* Review state
* PR link
* Audit events

### Outcome

The user can prove what happened and reuse or investigate previous work.

### Exact Page Flow

```txt
/runs
  → Filter by workspace/repo/status/user/date
  → Select run
  → /runs/:runId
  → Review event timeline
  → /runs/:runId/review or /runs/:runId/result
  → Re-run or save as template
```

---

## 5.11 Save Successful Run as Template Flow

### Motivation

The user completed a useful run and wants to repeat it later without rebuilding the configuration.

### Story

```txt
As a repeat user,
I want to save a successful run as a reusable template,
so that I can spawn the same workflow again for myself, my team, a client, or API users.
```

### Scenario

```txt
Given a completed successful run,
when the user clicks “Save as template,”
then the system should capture reusable configuration and let the user decide what is fixed, editable, shared, or API-spawnable.
```

### Feature

* Save as Template
* Agent Library
* Template Permissions
* API-Spawning Option

### Behavior

The product should:

* Summarize the source run.
* Extract reusable configuration.
* Ask what should stay fixed.
* Ask what should be editable.
* Ask who can use the template.
* Ask whether API spawning is allowed.
* Save the template to the library.

### Evidence

The UI should show:

* Source run
* Captured task
* Captured permissions
* Required inputs
* Required secrets
* Review policy
* Template visibility
* API example if enabled

### Outcome

The user turns one successful run into a repeatable workflow.

### Exact Page Flow

```txt
/runs/:runId/result
  → Click “Save as template”
  → /agents/templates/new?sourceRun=:runId
  → Review captured config
  → Choose fixed vs editable inputs
  → Set visibility
  → Set review policy
  → Enable API spawning if needed
  → Save
  → /agents/library
```

---

## 5.12 API Access / Programmatic Spawn Flow

### Motivation

The user wants to spawn agents from their own product, backend, customer workflow, or internal automation.

### Story

```txt
As a developer or devtool company,
I want to spawn agents through an API,
so that my own system can use background agents without building the full infrastructure.
```

### Scenario

```txt
Given a configured workspace, approved template, and scoped API key,
when an external system calls the agent run API,
then the platform should create a sandboxed run, enforce scope, stream events, and return results.
```

### Feature

* API Keys
* API Docs
* Agent Run API
* Webhooks
* API-Triggered Run History

### Behavior

The product should:

* Let the user create scoped API keys.
* Restrict keys by workspace, repo, template, budget, and review policy.
* Show example API requests.
* Let user configure webhooks.
* Accept agent run creation from external systems.
* Show API-triggered runs in history.
* Never pass the platform API key into the sandbox.

### Evidence

The UI should show:

* API key scope
* Example request
* Recent API calls
* Webhook delivery status
* API-triggered runs
* Result link
* Audit log

### Outcome

The user can embed agent spawning into their own system.

### Exact Page Flow

```txt
/dashboard
  → /settings/api-keys
  → Create scoped API key
  → Choose workspace/template/repo restrictions
  → Configure budget/review policy
  → /api-access/docs
  → Copy POST /v1/agent-runs example
  → External app calls API
  → /runs
  → Inspect API-triggered run
```

---

## 5.13 Team / Client Workspace Flow

### Motivation

The user runs agents for multiple teams, clients, customers, or organizations and needs clean separation.

### Story

```txt
As an operator,
I want each team, client, or customer to have a separate workspace,
so that repos, secrets, runs, logs, templates, and API keys do not mix.
```

### Scenario

```txt
Given a user works across multiple workspaces,
when they select or create a workspace,
then the product should isolate repos, secrets, API keys, templates, and run history to that workspace.
```

### Feature

* Workspace Management
* Scoped Repos
* Scoped Secrets
* Scoped API Keys
* Workspace Run History

### Behavior

The product should:

* Require workspace selection before spawning.
* Show workspace identity clearly.
* Scope repos to workspace.
* Scope secrets to workspace.
* Scope API keys to workspace.
* Scope run history to workspace.
* Show client-safe results.

### Evidence

The UI should show:

* Current workspace badge
* Workspace members
* Connected repos
* Available secrets
* API keys
* Runs for this workspace
* Client-safe reports

### Outcome

The user can operate across multiple parties safely.

### Exact Page Flow

```txt
/dashboard
  → /workspaces
  → Create/select workspace
  → /workspaces/:workspaceId/settings
  → Connect GitHub/repo
  → Add scoped secrets
  → Configure environment
  → /agents/library
  → Spawn workspace-scoped agent
  → /runs/:runId
  → /runs/:runId/result
```

---

## 5.14 Admin Governance Flow

### Motivation

The admin wants productivity from agents but cannot allow uncontrolled repo access, secret exposure, unreviewed PRs, or invisible work.

### Story

```txt
As a workspace admin,
I want to configure agent permissions, templates, budgets, and audit logs,
so that my team can use agents safely.
```

### Scenario

```txt
Given a company workspace,
when an admin enables agent usage,
then the product should allow them to configure members, roles, GitHub access, secrets, models, budgets, review policies, and approved templates.
```

### Feature

* Workspace Settings
* Members and Roles
* Agent Template Policy
* Secrets
* API Keys
* Audit Logs

### Behavior

The product should:

* Let admins manage members.
* Let admins configure roles.
* Let admins connect GitHub.
* Let admins configure secrets.
* Let admins configure allowed models.
* Let admins define budget limits.
* Let admins create approved templates.
* Let admins require reviews.
* Let admins audit usage.

### Evidence

The UI should show:

* Members
* Roles
* Connected repos
* Secrets
* API keys
* Approved templates
* Review policies
* Audit logs
* Run history

### Outcome

The organization can use agents safely and visibly.

### Exact Page Flow

```txt
/dashboard
  → /workspaces/:workspaceId/settings
  → Configure members/roles
  → Configure GitHub integration
  → Configure secrets
  → Configure allowed models/budgets
  → Create approved templates
  → Set review policies
  → /runs
  → Audit usage
```

---

# 6. Page Flow Map

```mermaid
flowchart TD
  A[Login] --> B[GitHub Onboarding]
  B --> C[Dashboard]
  C --> D[Choose Workspace]
  D --> E[Choose Repo or Project]
  E --> F[Agent Library]
  F --> G[Run Configuration]
  G --> H[Validate Environment and Secrets]
  H --> I{Validation Passed?}
  I -- No --> J[Resolve Missing Setup or Secrets]
  J --> H
  I -- Yes --> K[Spawn Agent]
  K --> L[Live Run Cockpit]
  L --> M{Approval Needed?}
  M -- Yes --> N[Approval Card]
  N --> L
  M -- No --> O[Run Completes]
  O --> P[Outcome Review]
  P --> Q{Accept Result?}
  Q -- No --> R[Request Revision or Re-run]
  R --> L
  Q -- Yes --> S[Open PR / Save Result]
  S --> T[Save as Template]
  T --> U[Agent Library]
  S --> V[Run History]
```

---

# 7. Precursor to Playwright Browser Testing

This section explains how to prepare for Playwright browser testing without jumping directly into test code.

Playwright tests should not begin as random button-clicking scripts.

They should come from the scenario flows above.

A good browser test answers:

```txt
Given the user is in this situation,
when they move through these pages,
then they should see this evidence
and reach this outcome.
```

That means the page flow document becomes the source for browser tests.

---

## 7.1 What Playwright Will Eventually Test

Playwright will test what a real user sees and does in the browser.

It should test:

* Can the user reach the page?
* Can the user complete the flow?
* Does the correct UI appear?
* Are required validations shown?
* Does the next page load?
* Does the final result appear?
* Are errors handled clearly?
* Are unsafe actions blocked?
* Are important states visible?

It should not only test implementation details.

It should test user-visible behavior.

---

## 7.2 Simple Testing Translation

Every scenario can become a browser test like this:

```txt
Scenario:
  User spawns agent from template.

Browser test:
  Go to dashboard.
  Select workspace.
  Open agent library.
  Choose template.
  Fill required inputs.
  Click validate.
  Confirm validation passes.
  Click spawn.
  Expect live run page to appear.
  Expect run status to be visible.
```

The browser test follows the same path as the user.

---

## 7.3 Acceptance Check Format

Before writing Playwright, write acceptance checks.

Format:

```txt
Flow:
  [Name of flow]

Precondition:
  [What must already exist]

Steps:
  1. [User action]
  2. [User action]
  3. [User action]

Expected Evidence:
  - [Visible UI proof]
  - [Visible UI proof]
  - [Visible UI proof]

Outcome:
  [What the user accomplishes]
```

Example:

```txt
Flow:
  Spawn agent from template

Precondition:
  User is logged in.
  User has a workspace.
  Workspace has a connected repo.
  Template exists.

Steps:
  1. Open dashboard.
  2. Select workspace.
  3. Open Agent Library.
  4. Select “Analyze repo.”
  5. Choose repo.
  6. Click Validate.
  7. Click Spawn Agent.

Expected Evidence:
  - Workspace name is visible.
  - Selected template is visible.
  - Repo name is visible.
  - Validation passed message is visible.
  - Run status is visible.

Outcome:
  User lands on the live run page for the new agent run.
```

This is almost a Playwright test, but in plain English.

---

## 7.4 What to Add to the UI Now to Make Playwright Easy Later

To make browser testing easier later, the UI should include stable identifiers.

Use simple `data-testid` values for important elements.

Examples:

```txt
data-testid="dashboard-page"
data-testid="workspace-selector"
data-testid="agent-library-page"
data-testid="template-card-ci-repair"
data-testid="run-config-page"
data-testid="validate-run-button"
data-testid="spawn-agent-button"
data-testid="run-cockpit-page"
data-testid="run-status"
data-testid="approval-card"
data-testid="review-page"
data-testid="open-pr-button"
```

These should describe user-facing roles, not implementation details.

Good:

```txt
data-testid="spawn-agent-button"
```

Avoid:

```txt
data-testid="blue-button-3"
```

---

## 7.5 Suggested Test IDs by Page

## Dashboard

```txt
dashboard-page
quick-start-section
recent-runs-section
workspace-list
create-agent-button
spawn-from-library-button
```

## Workspace Selector

```txt
workspace-selector-page
workspace-card
workspace-create-button
workspace-current-badge
```

## Agent Library

```txt
agent-library-page
template-search-input
template-card
template-card-ci-repair
template-card-analyze-repo
template-spawn-button
```

## Run Configuration

```txt
run-config-page
workspace-summary
repo-select
task-input
constraints-panel
validate-run-button
validation-status
spawn-agent-button
```

## Environment Settings

```txt
environment-settings-page
auto-detect-setup-button
install-command-input
test-command-input
build-command-input
required-secrets-list
run-validation-button
validation-log-panel
save-environment-profile-button
```

## Secrets

```txt
secrets-page
secret-create-button
secret-name-input
secret-value-input
secret-scope-select
secret-save-button
missing-secret-card
```

## Live Run Cockpit

```txt
run-cockpit-page
run-status
agent-event-stream
tool-call-card
terminal-log-card
approval-card
approve-action-button
reject-action-button
stop-run-button
open-review-button
```

## Review Page

```txt
review-page
agent-summary
changed-files-list
diff-viewer
test-results-panel
approve-result-button
request-revision-button
open-pr-button
```

## API Access

```txt
api-keys-page
create-api-key-button
api-key-scope-form
api-example-block
webhook-url-input
api-triggered-runs-table
```

## Run History

```txt
runs-page
runs-filter-status
runs-filter-workspace
runs-table
run-row
run-open-button
```

---

# 8. Example Plain-English Browser Test Plans

## 8.1 Test Plan: New User First Run

```txt
Flow:
  New user completes first read-only agent run.

Precondition:
  User can log in.
  GitHub onboarding can be mocked.
  At least one repo is available.

Steps:
  1. Open /login.
  2. Click Continue with GitHub.
  3. Complete mocked login.
  4. Land on /onboarding/github.
  5. Install or simulate GitHub App connection.
  6. Continue to dashboard.
  7. Select workspace.
  8. Select repo.
  9. Select “Analyze repo” template.
  10. Validate access.
  11. Spawn agent.

Expected Evidence:
  - Dashboard appears.
  - Workspace is visible.
  - Repo is visible.
  - Analyze repo template is selected.
  - Validation passed is visible.
  - Run cockpit page appears.
  - Run status is visible.

Outcome:
  User reaches the live run page for their first agent run.
```

---

## 8.2 Test Plan: Missing Secret Blocks Run

```txt
Flow:
  Missing secret blocks agent spawn until resolved.

Precondition:
  User is logged in.
  Workspace exists.
  Repo exists.
  Selected template requires DATABASE_URL.
  DATABASE_URL is not configured.

Steps:
  1. Open /runs/new.
  2. Select template requiring DATABASE_URL.
  3. Click Validate.
  4. Observe missing secret card.
  5. Click Add Secret.
  6. Add DATABASE_URL.
  7. Choose repo or environment scope.
  8. Save secret.
  9. Return to validation.
  10. Validate again.
  11. Spawn agent.

Expected Evidence:
  - Missing secret card is visible.
  - DATABASE_URL is named.
  - Secret save succeeds.
  - Validation passes after secret creation.
  - Spawn Agent button becomes available.

Outcome:
  User safely configures the secret and unblocks the run.
```

---

## 8.3 Test Plan: Approval Required During Run

```txt
Flow:
  Risky action requires approval.

Precondition:
  User is logged in.
  Agent run is active.
  Mock event stream includes risky command.

Steps:
  1. Open /runs/:runId.
  2. Wait for event stream.
  3. Observe approval card.
  4. Review command and risk.
  5. Click Approve.
  6. Confirm run continues.

Expected Evidence:
  - Approval card is visible.
  - Risk explanation is visible.
  - Approve button is visible.
  - Approval decision is recorded.
  - Run status returns to running.

Outcome:
  User remains in control of risky agent behavior.
```

---

## 8.4 Test Plan: Review Diff and Open Draft PR

```txt
Flow:
  User reviews agent changes and opens a draft PR.

Precondition:
  User is logged in.
  Agent run has completed with code changes.
  Mock diff and test result are available.

Steps:
  1. Open /runs/:runId/review.
  2. Review agent summary.
  3. Inspect changed files.
  4. Inspect diff.
  5. Inspect test results.
  6. Click Open Draft PR.

Expected Evidence:
  - Summary is visible.
  - Changed files are visible.
  - Diff viewer is visible.
  - Test results are visible.
  - Open Draft PR action succeeds.
  - PR link appears.

Outcome:
  User accepts the result and opens a draft PR.
```

---

## 8.5 Test Plan: Save Run as Reusable Template

```txt
Flow:
  User saves a successful run as a template.

Precondition:
  User is logged in.
  A successful run exists.

Steps:
  1. Open /runs/:runId/result.
  2. Click Save as Template.
  3. Review captured configuration.
  4. Choose which fields are editable.
  5. Set visibility.
  6. Save template.
  7. Open Agent Library.

Expected Evidence:
  - Source run is visible.
  - Captured task is visible.
  - Visibility setting is visible.
  - Save succeeds.
  - Template appears in Agent Library.

Outcome:
  User converts a one-off success into a reusable workflow.
```

---

# 9. How This Helps Implementation

This document gives the implementation team three things:

1. Page flows
   The exact routes users move through.

2. Behavior expectations
   What the product should do at each step.

3. Browser testing seeds
   Plain-English acceptance checks that can later become Playwright tests.

The developer should build pages with these flows in mind.

The tester should convert these scenarios into Playwright tests after the UI shell exists.

The product designer should use the evidence lists to decide what must be visible on each page.

---

# 10. Recommended First Testable Demo Flow

The first demo should focus on one clean path:

```txt
/login
  → /onboarding/github
  → /dashboard
  → choose workspace
  → choose repo
  → spawn from template
  → validate environment/secrets
  → /runs/:runId
  → /runs/:runId/review
  → open draft PR
  → save as template
  → show API snippet
```

This flow proves the main story:

> A user can safely run an agent for a specific workspace, watch what it does, review the result, and reuse or expose the workflow later.

---

# 11. Recommended First Playwright-Ready Acceptance Test

```txt
Flow:
  User spawns a mock CI repair agent and reviews the result.

Precondition:
  Auth is mocked.
  GitHub onboarding is mocked.
  Workspace exists.
  Repo exists.
  CI repair template exists.
  Mock event stream exists.
  Mock diff exists.

Steps:
  1. Open /login.
  2. Complete mocked login.
  3. Complete mocked GitHub onboarding.
  4. Land on dashboard.
  5. Select workspace.
  6. Select repo.
  7. Open Agent Library.
  8. Select “Fix failing CI.”
  9. Validate setup.
  10. Spawn agent.
  11. Watch mock run events.
  12. Open review.
  13. Inspect diff.
  14. Open draft PR.
  15. Save run as template.

Expected Evidence:
  - User is logged in.
  - Workspace is selected.
  - Repo is selected.
  - Template is selected.
  - Validation passes.
  - Run cockpit appears.
  - Tool events appear.
  - Terminal logs appear.
  - Review page appears.
  - Diff appears.
  - Draft PR link appears.
  - Template save succeeds.

Outcome:
  The app demonstrates the complete background-agent product loop.
```

This should be the first browser-testable story because it covers the core product value:

```txt
Scope
→ Configure
→ Validate
→ Spawn
→ Monitor
→ Review
→ Reuse
```
