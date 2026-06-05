# Iterative Complete-App Roadmap

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

Each phase should produce a complete, demoable app. Do not leave invisible gaps.

## Phase 0: Static design shell

Complete app:

- `/chat` page
- fake repo selector
- fake history
- fake context panel
- fake tool cards

Done when:

- user can visually understand the product
- no backend required
- all empty states handled

## Phase 1: Mock event runtime

Complete app:

- user types task
- fake agent streams events
- tool cards animate
- terminal logs stream
- diff appears
- approval card appears

Done when:

- demo feels like a real coding agent
- events are schema-driven
- no hardcoded UI-only hacks

## Phase 2: Auth + tenant shell

Complete app:

- Better Auth login
- tenant/org selection
- protected chat page
- mock runs scoped to tenant

Done when:

- unauthenticated users cannot access workspace
- tenant context is visible
- mock data is tenant-scoped

## Phase 3: API keys

Complete app:

- create/list/revoke API keys
- spawn mock run via API key
- key scopes/restrictions visible
- audit key usage

Done when:

- external curl can create a mock run
- revoked key cannot create a run
- key usage appears in history

## Phase 4: LiteLLM gateway integration

Complete app:

- model provider settings
- model routes
- create run-scoped LiteLLM key
- mock or real model call tracked by run

Done when:

- agent run has model route and usage
- no raw provider key goes to sandbox

## Phase 5: Local Docker sandbox

Complete app:

- control plane starts local Docker agent
- agent fetches contract
- agent streams real events
- cancellation stops container

Done when:

- run can execute a simple command
- logs appear in UI
- cleanup works

## Phase 6: GitHub App

Complete app:

- install GitHub App
- list repos
- select repo
- clone repo in sandbox
- read-only inspection run

Done when:

- repo access is installation-scoped
- user sees real repo metadata

## Phase 7: Draft PR run

Complete app:

- agent creates branch
- makes a small controlled change
- opens draft PR
- PR review page shows diff

Done when:

- no auto-merge
- approval gates exist
- PR URL shown

## Phase 8: Environment profiles

Complete app:

- manual environment profile editor
- setup validation run
- save passing profile
- use profile in future runs

Done when:

- setup failures produce actionable UI
- environment status visible before run

## Phase 9: Managed sandbox provider

Complete app:

- Daytona or Modal provider
- provider adapter implemented
- same run contract
- same UI

Done when:

- provider can be swapped without UI changes

## Phase 10: Evals and memory

Complete app:

- attach eval to run
- eval result shown
- memory candidates proposed
- user approves memory

Done when:

- quality gate can block PR
- approved memory affects next run
