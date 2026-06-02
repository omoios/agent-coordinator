# Pre-Launch Architecture Checklist

## Tenant isolation

- [ ] Every authoritative row has tenant ID.
- [ ] Every API resolves tenant before action.
- [ ] Cross-tenant access tests exist or are planned.

## API keys

- [ ] Keys are hashed.
- [ ] Raw key shown only once.
- [ ] Scopes exist.
- [ ] Restrictions exist.
- [ ] Revocation works.
- [ ] Usage events are logged.

## Secrets

- [ ] Raw provider keys not stored in normal DB columns.
- [ ] Agent sandboxes do not receive platform API keys.
- [ ] Runtime credentials are short-lived.
- [ ] Logs are redacted.

## Sandboxes

- [ ] Sandbox lifecycle states exist.
- [ ] Stop action revokes credentials.
- [ ] Orphan cleanup exists.
- [ ] Runtime limits exist.

## LiteLLM

- [ ] Per-run virtual key exists.
- [ ] Usage maps to run ID.
- [ ] Model route is visible.
- [ ] Budget limits exist.

## UI

- [ ] Chat workspace has empty/loading/error states.
- [ ] Stop button exists.
- [ ] Run status is clear.
- [ ] Diff/PR review is clear.
