# Artifact Store — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
Run outputs: logs, diffs, patches, screenshots, traces.

                    ┌──────────────────────┐
                    │    ArtifactStore     │
                    │                      │
                    │  store() ──────────→ object storage + metadata
                    │  get()   ──────────→ fetch from object storage
                    │  list()  ──────────→ query by run/kind
                    │  delete() ─────────→ soft-delete + schedule removal
                    │  exportRun() ──────→ bundle all run artifacts
                    │  redact() ─────────→ strip secrets before storage
                    └──────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
      ┌──────────────┐      ┌────────────────┐
      │ Object Store │      │   Postgres     │
      │ (R2 / S3)    │      │  (metadata)    │
      │              │      │                │
      │ blobs, large │      │  pointers,     │
      │ files, logs  │      │  hashes, tags  │
      └──────────────┘      └────────────────┘
```

**The artifact store handles everything the agent produces that isn't code.** Logs stay, diffs stay, but secrets get stripped before anything touches disk.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: store an artifact

def store_artifact(run_id, kind, content):
    # 1. Redact secrets
    safe_content = redact(content, patterns=[
        "sk-*", "ghp_*", "AKIA*",
        "-----BEGIN.*KEY-----",
    ])

    # 2. Hash for integrity
    content_hash = sha256(safe_content)

    # 3. Upload to object storage
    storage_key = f"artifacts/{run_id}/{kind}/{timestamp()}"
    object_store.put(storage_key, safe_content)

    # 4. Record metadata
    db.insert("agent_artifacts", {
        "run_id": run_id,
        "kind": kind,
        "storage_key": storage_key,
        "content_hash": content_hash,
        "size_bytes": len(safe_content),
        "redacted": content != safe_content,
    })

    return storage_key


# Pseudocode: export a run

def export_run(run_id):
    # Collect everything from this run
    artifacts = db.query("SELECT * FROM agent_artifacts WHERE run_id = ?", run_id)
    events = db.query("SELECT * FROM agent_run_events WHERE run_id = ?", run_id)
    run = db.query("SELECT * FROM agent_runs WHERE id = ?", run_id)

    # Build bundle
    bundle = {
        "run": run,
        "events": events,
        "artifacts": []
    }

    for artifact in artifacts:
        content = object_store.get(artifact.storage_key)
        bundle["artifacts"].append({
            "kind": artifact.kind,
            "content": content,
            "created_at": artifact.created_at
        })

    # Package and return download URL
    archive = create_tar_gz(bundle)
    export_key = f"exports/{run_id}/{timestamp()}.tar.gz"
    object_store.put(export_key, archive, ttl="7d")

    return generate_download_url(export_key)
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Core types ───

type ArtifactKind =
  | "terminal_log"
  | "diff"
  | "patch"
  | "screenshot"
  | "trace"
  | "bundle"
  | "setup_log"
  | "test_output"
  | "eval_report";

interface Artifact {
  id: string;
  tenantId: string;
  runId: string;
  kind: ArtifactKind;
  storageKey: string;
  contentType: string;
  sizeBytes: number;
  contentHash: string;
  redacted: boolean;
  expiresAt: Date;
  createdAt: Date;
}

interface NewArtifact {
  tenantId: string;
  runId: string;
  kind: ArtifactKind;
  content: Buffer | string;
  contentType: string;
}

interface ArtifactFilter {
  kind?: ArtifactKind;
  since?: Date;
  until?: Date;
  redacted?: boolean;
}

interface ExportBundle {
  downloadUrl: string;
  expiresAt: Date;
  sizeBytes: number;
  artifactCount: number;
}

// ─── ArtifactStore interface ───

interface ArtifactStore {
  store(artifact: NewArtifact): Promise<Artifact>;
  get(artifactId: string): Promise<ArtifactContent | null>;
  list(runId: string, filter?: ArtifactFilter): Promise<Artifact[]>;
  delete(artifactId: string): Promise<void>;
  exportRun(runId: string): Promise<ExportBundle>;
}

// ─── Implementation ───

class ArtifactStoreImpl implements ArtifactStore {
  constructor(
    private objectStore: ObjectStore,
    private db: D1Database | PostgresClient,
    private redactionEngine: RedactionEngine,
    private config: {
      retentionDays: Record<ArtifactKind, number>;
      exportTtlDays: number;
      maxExportSize: number;
    },
  ) {}

  async store(input: NewArtifact): Promise<Artifact> {
    const content = typeof input.content === "string"
      ? Buffer.from(input.content)
      : input.content;

    // 1. Redact secrets before storage
    const { redacted, wasRedacted } = await this.redactionEngine.redact(content);

    // 2. Hash for integrity verification
    const hash = this.hash(redacted);

    // 3. Generate storage key
    const storageKey = this.buildStorageKey(input.runId, input.kind);

    // 4. Upload to object store
    await this.objectStore.put(storageKey, redacted, {
      contentType: input.contentType,
      metadata: {
        runId: input.runId,
        kind: input.kind,
        hash,
        redacted: String(wasRedacted),
      },
    });

    // 5. Calculate expiry
    const retentionDays = this.config.retentionDays[input.kind] ?? 30;
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + retentionDays);

    // 6. Record metadata in DB
    const artifact: Artifact = {
      id: generateId("art"),
      tenantId: input.tenantId,
      runId: input.runId,
      kind: input.kind,
      storageKey,
      contentType: input.contentType,
      sizeBytes: redacted.length,
      contentHash: hash,
      redacted: wasRedacted,
      expiresAt,
      createdAt: new Date(),
    };

    await this.db
      .insertInto("agent_artifacts")
      .values(artifact)
      .execute();

    return artifact;
  }

  async get(artifactId: string): Promise<ArtifactContent | null> {
    const record = await this.db
      .selectFrom("agent_artifacts")
      .selectAll()
      .where("id", "=", artifactId)
      .where("deleted_at", "is", null)
      .executeTakeFirst();

    if (!record) return null;

    const content = await this.objectStore.get(record.storageKey);
    if (!content) return null;

    return {
      artifact: record,
      content,
    };
  }

  async list(runId: string, filter?: ArtifactFilter): Promise<Artifact[]> {
    let query = this.db
      .selectFrom("agent_artifacts")
      .selectAll()
      .where("run_id", "=", runId)
      .where("deleted_at", "is", null);

    if (filter?.kind) {
      query = query.where("kind", "=", filter.kind);
    }
    if (filter?.since) {
      query = query.where("created_at", ">=", filter.since);
    }
    if (filter?.redacted !== undefined) {
      query = query.where("redacted", "=", filter.redacted);
    }

    return query.orderBy("created_at", "asc").execute();
  }

  async delete(artifactId: string): Promise<void> {
    const record = await this.db
      .selectFrom("agent_artifacts")
      .selectAll()
      .where("id", "=", artifactId)
      .executeTakeFirst();

    if (!record) return;

    // 1. Soft-delete metadata
    await this.db
      .updateTable("agent_artifacts")
      .set({ deleted_at: new Date() })
      .where("id", "=", artifactId)
      .execute();

    // 2. Schedule object deletion (24h cooldown)
    await this.objectStore.deleteAfter(record.storageKey, 60 * 60 * 24);
  }

  async exportRun(runId: string): Promise<ExportBundle> {
    // 1. Collect all artifacts for this run
    const artifacts = await this.list(runId);

    // 2. Fetch content for each
    const bundle = await this.buildExportBundle(runId, artifacts);

    // 3. Upload export archive
    const exportKey = `exports/${runId}/${Date.now()}.tar.gz`;
    const archiveBuffer = await this.packageBundle(bundle);

    await this.objectStore.put(exportKey, archiveBuffer, {
      contentType: "application/gzip",
      metadata: {
        runId,
        artifactCount: String(artifacts.length),
        exportedAt: new Date().toISOString(),
      },
      ttlDays: this.config.exportTtlDays,
    });

    // 4. Generate download URL
    const downloadUrl = await this.objectStore.generateDownloadUrl(
      exportKey,
      { expiresIn: this.config.exportTtlDays * 86400 },
    );

    return {
      downloadUrl,
      expiresAt: new Date(Date.now() + this.config.exportTtlDays * 86400000),
      sizeBytes: archiveBuffer.length,
      artifactCount: artifacts.length,
    };
  }

  // ─── Private ───

  private buildStorageKey(runId: string, kind: ArtifactKind): string {
    const ts = Date.now();
    const random = Math.random().toString(36).slice(2, 8);
    return `artifacts/${runId}/${kind}/${ts}-${random}`;
  }

  private hash(content: Buffer): string {
    const crypto = require("crypto");
    return crypto.createHash("sha256").update(content).digest("hex");
  }

  private async buildExportBundle(
    runId: string,
    artifacts: Artifact[],
  ): Promise<ExportArtifactBundle> {
    const items: ExportArtifactItem[] = [];

    for (const artifact of artifacts) {
      const content = await this.objectStore.get(artifact.storageKey);
      items.push({
        kind: artifact.kind,
        contentType: artifact.contentType,
        content: content ?? Buffer.from(""),
        createdAt: artifact.createdAt,
      });
    }

    // Also fetch run metadata and events
    const run = await this.db
      .selectFrom("agent_runs")
      .selectAll()
      .where("id", "=", runId)
      .executeTakeFirst();

    return { run, artifacts: items };
  }

  private async packageBundle(bundle: ExportArtifactBundle): Promise<Buffer> {
    // Create a structured JSON bundle
    // In production, use tar-stream or archiver
    const json = JSON.stringify({
      run: bundle.run,
      exportedAt: new Date().toISOString(),
      artifacts: bundle.artifacts.map(a => ({
        kind: a.kind,
        contentType: a.contentType,
        content: a.content.toString("base64"),
        createdAt: a.createdAt,
      })),
    });

    return Buffer.from(json);
  }
}
```

---

## Layer 4 — Redaction Pipeline

```typescript
// ─── Redaction engine ───

interface RedactionEngine {
  redact(content: Buffer): Promise<{ redacted: Buffer; wasRedacted: boolean }>;
}

class SecretPatternRedactor implements RedactionEngine {
  constructor(
    private patterns: RedactionPattern[],
    private config: { replacement: string },
  ) {
    this.config.replacement ??= "[REDACTED]";
  }

  async redact(content: Buffer): Promise<{
    redacted: Buffer;
    wasRedacted: boolean;
  }> {
    let text = content.toString("utf-8");
    let wasRedacted = false;

    for (const pattern of this.patterns) {
      const matches = text.match(pattern.regex);
      if (matches) {
        wasRedacted = true;
        text = text.replace(pattern.regex, this.config.replacement);
      }
    }

    return {
      redacted: Buffer.from(text, "utf-8"),
      wasRedacted,
    };
  }
}

// ─── Default redaction patterns (from config) ───
const DEFAULT_REDACTION_PATTERNS: RedactionPattern[] = [
  // OpenAI keys
  { name: "openai_key", regex: /sk-[A-Za-z0-9]{20,}/g },
  // Anthropic keys
  { name: "anthropic_key", regex: /sk-ant-[A-Za-z0-9]{20,}/g },
  // GitHub tokens
  { name: "github_token", regex: /ghp_[A-Za-z0-9]{36}/g },
  { name: "github_installation_token", regex: /ghs_[A-Za-z0-9]{36}/g },
  // AWS access keys
  { name: "aws_access_key", regex: /AKIA[A-Z0-9]{16}/g },
  // SSH private keys (multi-line)
  { name: "ssh_key", regex: /-----BEGIN[\s\w]+KEY-----[\s\S]*?-----END[\s\w]+KEY-----/g },
  // JWT tokens
  { name: "jwt", regex: /eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g },
  // URL passwords
  { name: "url_password", regex: /\/\/([^:@]+):([^@]+)@/g, replaceWith: "//$1:[REDACTED]@" },
  // Generic .env-style values
  { name: "env_secret", regex: /(API_KEY|SECRET|PASSWORD|TOKEN)=.{8,}/g },
];

// ─── Tenant custom patterns ───
// Tenants can add their own patterns via the Agent Rules page:
//   pattern: "ACME_INTERNAL_KEY-[A-Z0-9]{32}"
//   name: "acme_internal_key"
```

---

## Layer 5 — Retention Lifecycle (Cron Job)

```typescript
// ─── Scheduled job: expire artifacts ───
// Runs daily via cron trigger.

async function expireArtifacts(db: Database, objectStore: ObjectStore): Promise<number> {
  const expired = await db
    .selectFrom("agent_artifacts")
    .selectAll()
    .where("expires_at", "<", new Date())
    .where("deleted_at", "is", null)
    .execute();

  for (const artifact of expired) {
    // 1. Mark as expired
    await db
      .updateTable("agent_artifacts")
      .set({ deleted_at: new Date() })
      .where("id", "=", artifact.id)
      .execute();

    // 2. Schedule object deletion
    await objectStore.deleteAfter(artifact.storageKey, 86400); // 24h cool-down
  }

  return expired.length;
}

// ─── Billing report (keeps metadata for 90 days after content deletion) ───
async function cleanupBillingTraces(db: Database): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 90);

  const result = await db
    .deleteFrom("agent_artifacts")
    .where("deleted_at", "<", cutoff)
    .execute();

  return result.numDeletedRows ?? 0;
}
```

---

## Layer 6 — Wiring: Artifact Store ↔ Other Subsystems

```typescript
// ─── Connected during run execution ───
class RunArtifactCollector {
  constructor(
    private artifactStore: ArtifactStore,
    private eventStream: EventStream,
  ) {}

  async onCommandOutput(runId: string, tenantId: string, output: string): Promise<void> {
    // Periodically flush command output as terminal_log artifacts
    await this.artifactStore.store({
      tenantId,
      runId,
      kind: "terminal_log",
      content: output,
      contentType: "text/plain",
    });
  }

  async onDiffCreated(runId: string, tenantId: string, diff: string): Promise<void> {
    const artifact = await this.artifactStore.store({
      tenantId,
      runId,
      kind: "diff",
      content: diff,
      contentType: "text/plain",
    });

    // Emit event so the UI knows a new diff artifact is available
    this.eventStream.emit(runId, {
      type: "artifact.created",
      artifactId: artifact.id,
      kind: "diff",
    });
  }

  async onRunComplete(runId: string, tenantId: string): Promise<void> {
    // Generate eval report artifact
    const evalResults = await this.fetchEvalResults(runId);
    await this.artifactStore.store({
      tenantId,
      runId,
      kind: "eval_report",
      content: JSON.stringify(evalResults, null, 2),
      contentType: "application/json",
    });
  }
}
```
