# Runbooks — operational procedures

These files document operational debugging and triage procedures for the
agent-coordinator platform.

## Files

| File | Purpose |
|------|---------|
| `scanning-errors.md` | How to find and review errors across the two log planes (control-plane Worker+DO and Modal sandbox/bridge). Covers `npm run logs` (`scripts/cf-logs.ts`), `npx wrangler tail`, `modal app logs open-inspect`, and the durable audit log in Postgres. |
| `github-oauth-verification.md` | Step-by-step verification of the GitHub OAuth flow. Covers token exchange, installation lookup, and troubleshooting common failure modes. |

## When to use these

- **Seeing production errors?** Start with `scanning-errors.md` — it explains the trace_id correlation model and which log plane to check first.
- **OAuth flow broken?** `github-oauth-verification.md` walks through the entire chain.
- **Agent run failed but no error log?** Check `scanning-errors.md` — failed runs log at `info`/`warn`, not `error`.

## Related

- `docs/debugging.md` — trace_id correlation diagram and event catalog
- `docs/real-modal-loop-status.md` — Modal sandbox loop status
- `AGENTS.md` § "Deeper references" — debugging gotchas
