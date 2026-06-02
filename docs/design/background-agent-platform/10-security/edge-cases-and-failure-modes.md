# Edge Cases and Failure Modes

## Credential failure

- API key revoked mid-run
- LiteLLM key expires mid-run
- GitHub token expires
- BYOK provider key invalid
- registry credential invalid

## Runtime failure

- sandbox boots but agent fails
- agent loses connection
- command hangs
- sandbox OOMs
- provider outage
- cleanup fails

## Data failure

- D1 chat write succeeds but Postgres run update fails
- event sequence gap
- artifact upload fails
- webhook delivery fails

## Security failure

- secret printed in terminal
- secret committed to branch
- malicious repo attempts network exfiltration
- prompt injection tells agent to ignore policy
- custom image contains malware

## Required response shape

Every edge case needs detection, user-visible state, internal alert, retry/cancel behavior, cleanup behavior, and audit event.
