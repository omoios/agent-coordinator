# Artifact Store — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: Store a Terminal Log

```
During a run, the agent runs tests:

  $ pnpm test
  PASS src/auth/session.test.ts
  PASS src/auth/login.test.ts
  Tests: 24 passed, 24 total

The ArtifactCollector captures this output:

  artifactStore.store({
    tenantId: "acme",
    runId: "run_123",
    kind: "terminal_log",
    content: "PASS src/auth/session.test.ts\nPASS src/auth/login.test.ts\nTests: 24 passed, 24 total",
    contentType: "text/plain",
  })

Result:
  - Content redacted (no secrets found ✓)
  - Uploaded to: artifacts/run_123/terminal_log/1717430400000-abc123
  - Record in agent_artifacts:
    id: "art_001", kind: "terminal_log", size: 89, redacted: false
```

---

## Example 2: Redaction in Action

```
Agent runs a command that prints an API key:

  $ curl -H "Authorization: Bearer sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" https://api.example.com

The artifact store redacts before persisting:

  ArtifactStore.store():
    redactionEngine.redact(buffer)
      → Found pattern: "openai_key" (sk-proj-*)
      → Replaced with "[REDACTED]"

  Stored content:
    "$ curl -H \"Authorization: Bearer [REDACTED]\" https://api.example.com"

  Metadata:
    redacted: true
```

---

## Example 3: Export a Run

```
After a run completes, the user clicks "Export" on the Run History page:

  artifactStore.exportRun("run_123")

  Collects:
    - 1 terminal_log artifact (8 KB)
    - 2 diff artifacts (12 KB each)
    - 1 eval_report artifact (4 KB)
    - Run metadata + event stream (245 events)

  Packages into:
    exports/run_123/1717430400000.tar.gz (356 KB)

  Returns:
    downloadUrl: "https://storage.example.com/exports/run_123/1717430400000.tar.gz?token=...",
    expiresAt: 2026-06-10T12:00:00Z,
    sizeBytes: 364544,
    artifactCount: 4

  The user downloads the archive and gets:
    run.json
    events.jsonl
    artifacts/
      terminal_log_001.log
      diff_001.patch
      diff_002.patch
      eval_report_001.json
```

---

## Example 4: Retention Expiry

```
A terminal_log artifact is set to expire in 30 days.

  Cron job (daily):
    expireArtifacts()
      → Found 1,247 expired artifacts across all tenants
      → For each:
        1. Mark agent_artifacts.deleted_at = now
        2. Schedule object deletion in 24h
      → 1,247 artifacts marked for deletion

  Next day:
    cleanupBillingTraces()
      → Hard-deletes metadata older than 90 days
      → 38 records removed

The artifact is gone from the UI. Billing trail kept for 90 days.
```
