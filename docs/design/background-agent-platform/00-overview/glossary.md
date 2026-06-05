# Glossary

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Tenant

A customer boundary. A tenant contains users, teams, repos, environments, secrets, model routes, API keys, and agent runs.

## Control plane

The trusted backend that makes authorization, policy, token, and orchestration decisions.

## Agent controller

A service that starts and monitors sandboxes through provider adapters.

## Sandbox

An isolated compute environment where the agent runtime executes.

## Agent runtime

The program inside the sandbox that receives a run contract, clones or inspects the repo, calls tools/models, and streams events.

## Platform API key

A customer-facing credential used to create and manage agent runs.

## Run token

A short-lived internal credential for one sandbox/run.

## LiteLLM virtual key

A short-lived model-gateway key that lets a run call approved model routes.

## BYOK provider key

A tenant-supplied OpenAI, Anthropic, Gemini, OpenRouter, Azure, or other model key.

## Environment profile

A durable definition of how to set up a repo for agent work.

## Policy

A set of rules controlling agent capabilities.

## Eval

A grading/checking system that determines whether a run is acceptable.

## Memory

Approved durable knowledge that can be recalled across runs.

## Artifact

A run output such as logs, diffs, patches, screenshots, traces, or reports.
