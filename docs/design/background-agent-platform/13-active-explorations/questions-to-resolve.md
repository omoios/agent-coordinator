# Active Questions to Resolve

> **Status:** Open questions / unresolved — do not read these as settled decisions.

## Architecture

- Should the agent controller be Python or Node?
- Should D1 hold all chat logs or only session caches?
- Should Durable Objects coordinate live runs?
- How much should Postgres know about chat messages?
- Should LiteLLM be shared or per-tenant?
- Should API key restrictions be JSON first or normalized tables?

## Security

- How are secrets vaulted?
- Are per-tenant encryption keys needed?
- What is the redaction pipeline?
- How are custom Docker images scanned?
- What happens when a secret leaks?

## Product

- Which actor is first?
- Is the first demo CI repair, environment setup, or API-run spawning?
- How visible should model routing be?
- How visible should subagents be?
- What is the simplest first successful run?
