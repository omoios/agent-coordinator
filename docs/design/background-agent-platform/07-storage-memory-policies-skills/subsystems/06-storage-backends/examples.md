# Storage Backends — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: DbStorageBackend — Write Then Read

```
An agent proposes a memory:

  VFS routes to → DbStorageBackend

  write("/memories/proposed/auth-fix.md", "...", scope: {type:"run", id:"run_123"})

  INSERT INTO agent_files (tenant_id, scope_type, scope_id, path, kind, content_md, version)
  VALUES ('acme', 'run', 'run_123', '/memories/proposed/auth-fix.md', 'memory', '...', 1);

  INSERT INTO agent_file_versions (file_id, version, content_md, created_by_type)
  VALUES ('af_001', 1, '...', 'agent');

  ✓ Written. Version 1.

Later, the agent reads it:

  read("/memories/proposed/auth-fix.md", scope: {type:"run", id:"run_123"})

  SELECT * FROM agent_files
  WHERE tenant_id = 'acme' AND path = '/memories/proposed/auth-fix.md'
    AND scope_type = 'run' AND scope_id = 'run_123'
    AND deleted_at IS NULL;

  → Returns the file with version: 1
```

---

## Example 2: ObjectStorageBackend — Large Diff

```
Agent generates a 2 MB diff across 47 files.

  VFS routes to → ObjectStorageBackend

  write("/artifacts/run_123/diff.patch", largeDiff, scope: {type:"tenant", id:"acme"})

  Key: artifacts/acme/artifacts/run_123/diff.patch
  Uploads 2 MB to R2.

  Returns FileEntry (content NOT buffered in memory for large files).
  Agent receives a reference, not the full content:
    {
      path: "/artifacts/run_123/diff.patch",
      content: "",  // not loaded — use read() to stream
      metadata: { size: 2097152 }
    }

  Actual content is streamed on demand via read().
```

---

## Example 3: VectorStore — Semantic Recall

```
A new run starts with task: "Fix payment intent creation"

  VectorStore.search():
    embedding = embed("Fix payment intent creation")
    → [0.001, -0.023, 0.045, ...]  (1536 dimensions)

    SELECT chunk_text, source_path,
           cosine_distance(embedding, '[0.001,-0.023,0.045,...]') AS distance
    FROM memory_chunks
    WHERE tenant_id = 'acme'
    ORDER BY distance ASC
    LIMIT 5;

    Results:
      distance: 0.08  → "Payment intents require a valid Customer object"
      distance: 0.12  → "Test mode uses card number 4242..."
      distance: 0.31  → "Checkout tests need mock Stripe session"
      distance: 0.45  → "This repo uses pnpm" (not relevant — filtered)
      distance: 0.52  → "PR template requires changelog" (not relevant — filtered)

    Returns top 3 (minScore: 0.7 → max distance: 0.3):
      → 3 memories with score >= 0.7
```

---

## Example 4: VaultStore — Secret Injection (Not via VFS)

```
During sandbox creation, the control plane resolves secrets:

  SecretVault.resolveForRun(runContext):
    tenant: acme
    repo: web-app
    env: staging

    1. Load org-level secrets for acme
       → STRIPE_TEST_KEY: (encrypted)
    2. Load repo-level secrets for web-app
       → DATABASE_URL: (encrypted)
    3. Load env-level secrets for staging
       → STAGING_API_KEY: (encrypted)
    4. Decrypt each with tenant-specific AES-GCM key

  Result:
    {
      STRIPE_TEST_KEY: "sk_test_...",
      DATABASE_URL: "postgres://...",
      STAGING_API_KEY: "stg_..."
    }

  These are injected as environment variables into the sandbox.
  The agent never reads them from VFS. They're just $STRIPE_TEST_KEY.

  Sandbox never knows the encryption key or where secrets are stored.
```
