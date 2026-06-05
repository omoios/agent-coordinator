# Executive Summary

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

You are designing an API-first, multi-tenant background coding agent platform.

The product is not simply a coding chatbot. It is a control plane for safely spawning, observing, limiting, evaluating, and stopping coding agents across tenants, repositories, environments, model providers, and sandbox providers.

## Positioning

An API-first control plane for safe, observable, multi-tenant background coding agents.

## Core product promise

A developer, team, or external system can ask for work to be done on a repository. Your platform turns that request into a governed agent run with policy, secrets, model routing, sandbox isolation, logs, diffs, evals, and auditability.

## Main architecture

```txt
User or Customer Server
  -> Cloudflare/API Control Plane
  -> Better Auth / API Key Auth
  -> Tenant + Policy Resolver
  -> Postgres Metadata DB
  -> D1 Chat/Session DB
  -> LiteLLM Model Gateway
  -> Agent Controller
  -> Sandbox Provider
  -> Agent Runtime
  -> GitHub / Repo / PR
```

## Credential principle

Long-lived credentials authorize creation of short-lived credentials.

```txt
Platform API key
  -> creates agent run
  -> creates short-lived run token
  -> creates short-lived LiteLLM virtual key
  -> creates short-lived GitHub installation token
  -> starts sandbox
```

The customer platform API key should never be placed inside an agent sandbox.

## Recommended product wedge

The strongest underserved actors are likely:

1. Internal platform and DevEx teams
2. API-first devtool/product companies embedding agent infrastructure
3. Agencies and consultants managing many client codebases

## Recommended v1 shape

Start with a strong mock-first chat workspace, then replace mocks with real infrastructure one subsystem at a time.
