# Storage Backends — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
The bottom layer. Every backend implements one interface.

                    ┌─────────────────────────┐
                    │     StorageBackend      │
                    │                         │
                    │  read(path, scope)      │
                    │  write(path, content)   │
                    │  delete(path)           │
                    │  list(prefix)           │
                    └─────────────────────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        │                     │                     │
        ▼                     ▼                     ▼
┌───────────────┐   ┌───────────────┐   ┌───────────────────┐
│ DbStorage     │   │ ObjectStore   │   │   VectorStore     │
│ Backend       │   │ Backend       │   │   Backend         │
│               │   │               │   │                   │
│ Postgres/D1   │   │ R2 / S3 / GCS │   │ pgvector / Pine   │
│ agent_files   │   │ large blobs   │   │ cone / Cloudflare │
│ metadata      │   │ artifacts     │   │ Vectorize         │
│ versions      │   │ exports       │   │                   │
└───────────────┘   └───────────────┘   └───────────────────┘
                              │
                              ▼
                     ┌───────────────┐
                     │  VaultStore   │
                     │               │
                     │  (Secrets —   │
                     │  never through │
                     │  agent VFS)   │
                     └───────────────┘
```

**Every backend implements the same interface.** The VFS routes to the right one by path prefix. Adding a new backend (Git-backed, S3, local FS) means implementing one interface.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: the backend interface

class StorageBackend:
    def read(path, scope):
        """Return FileEntry or None"""
        pass

    def write(path, content, scope):
        """Create or update a file"""
        pass

    def delete(path, scope):
        """Soft-delete by default"""
        pass

    def list(prefix, scope):
        """Return all files under prefix"""
        pass


class DbStorageBackend(StorageBackend):
    """Files stored in Postgres/D1 rows"""

    def read(self, path, scope):
        row = db.query("""
            SELECT * FROM agent_files
            WHERE tenant_id = ? AND path = ?
              AND scope_type = ? AND scope_id = ?
              AND deleted_at IS NULL
        """, scope.tenant_id, path, scope.type, scope.id)
        return row_to_entry(row) if row else None

    def write(self, path, content, scope):
        # Upsert: insert or update
        row = db.query("""
            INSERT INTO agent_files (tenant_id, scope_type, scope_id,
                                     path, kind, content_md, version)
            VALUES (?, ?, ?, ?, ?, ?, 1)
            ON CONFLICT (tenant_id, path, scope_type, scope_id)
            DO UPDATE SET content_md = ?, version = version + 1
            RETURNING *
        """, ...)
        return row_to_entry(row)


class ObjectStorageBackend(StorageBackend):
    """Large files stored in R2/S3"""

    def __init__(self, bucket, prefix="artifacts/"):
        self.bucket = bucket
        self.prefix = prefix

    def read(self, path, scope):
        key = f"{self.prefix}{scope.tenant_id}/{path}"
        blob = self.bucket.get(key)
        return FileEntry(path=path, content=blob.body) if blob else None


class VectorStoreBackend:
    """Semantic search, not file I/O"""

    def search(self, query_embedding, filter, top_k):
        return self.db.query("""
            SELECT text, source_path, source_run_id,
                   cosine_distance(embedding, ?) AS distance
            FROM memory_chunks
            WHERE tenant_id = ?
            ORDER BY distance
            LIMIT ?
        """, query_embedding, filter.tenant_id, top_k)

    def insert(self, chunk):
        self.db.query("""
            INSERT INTO memory_chunks (id, tenant_id, text, embedding,
                                       source_path, source_run_id)
            VALUES (?, ?, ?, ?, ?, ?)
        """, ...)
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Base interface ───

interface StorageBackend {
  read(path: string, scope: ScopeRef): Promise<FileEntry | null>;
  write(path: string, content: string, scope: ScopeRef, options?: WriteOptions): Promise<FileEntry>;
  delete(path: string, scope: ScopeRef): Promise<void>;
  list(prefix: string, scope: ScopeRef): Promise<FileEntry[]>;
}

interface WriteOptions {
  kind?: "policy" | "memory" | "skill" | "run_summary" | "artifact";
  writableByAgent?: boolean;
  changeSummary?: string;
}
```

---

### DbStorageBackend

```typescript
// ─── Postgres-backed VFS files ───

class DbStorageBackend implements StorageBackend {
  constructor(
    private db: DrizzleClient | D1Database,
    private config: { tableName: string },
  ) {}

  async read(path: string, scope: ScopeRef): Promise<FileEntry | null> {
    const row = await this.db
      .selectFrom(this.config.tableName)
      .selectAll()
      .where("tenant_id", "=", scope.id)
      .where("path", "=", path)
      .where("scope_type", "=", scope.type)
      .where("scope_id", "=", scope.id)
      .where("deleted_at", "is", null)
      .executeTakeFirst();

    if (!row) return null;

    return {
      path: row.path,
      content: row.content_md,
      metadata: {
        kind: row.kind,
        scope: { type: row.scope_type, id: row.scope_id },
        version: row.version,
        writable: row.writable_by_agent,
        size: row.content_md?.length ?? 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    };
  }

  async write(
    path: string,
    content: string,
    scope: ScopeRef,
    options?: WriteOptions,
  ): Promise<FileEntry> {
    const now = new Date();

    // Upsert: INSERT ... ON CONFLICT DO UPDATE
    const row = await this.db
      .insertInto(this.config.tableName)
      .values({
        id: generateId("af"),
        tenant_id: scope.id,
        scope_type: scope.type,
        scope_id: scope.id,
        path,
        kind: options?.kind ?? "memory",
        content_md: content,
        content_hash: this.hash(content),
        version: 1,
        writable_by_agent: options?.writableByAgent ?? true,
        created_by_type: "agent",
        created_at: now,
        updated_at: now,
      })
      .onConflict((oc) =>
        oc.columns(["tenant_id", "path", "scope_type", "scope_id"]).doUpdateSet({
          content_md: content,
          content_hash: this.hash(content),
          version: this.db.raw("version + 1"),
          updated_at: now,
          writable_by_agent: options?.writableByAgent ?? this.db.raw("writable_by_agent"),
        }),
      )
      .returningAll()
      .executeTakeFirstOrThrow();

    // Also record in agent_file_versions
    await this.db.insertInto("agent_file_versions").values({
      id: generateId("afv"),
      file_id: row.id,
      version: row.version,
      content_md: content,
      content_hash: row.content_hash,
      change_summary: options?.changeSummary ?? `Updated by agent`,
      created_by_type: "agent",
      created_at: now,
    }).execute();

    return {
      path: row.path,
      content: row.content_md,
      metadata: {
        kind: row.kind,
        scope: { type: row.scope_type, id: row.scope_id },
        version: row.version,
        writable: row.writable_by_agent,
        size: row.content_md?.length ?? 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    };
  }

  async delete(path: string, scope: ScopeRef): Promise<void> {
    await this.db
      .updateTable(this.config.tableName)
      .set({ deleted_at: new Date() })
      .where("tenant_id", "=", scope.id)
      .where("path", "=", path)
      .where("scope_type", "=", scope.type)
      .where("scope_id", "=", scope.id)
      .execute();
  }

  async list(prefix: string, scope: ScopeRef): Promise<FileEntry[]> {
    const rows = await this.db
      .selectFrom(this.config.tableName)
      .selectAll()
      .where("tenant_id", "=", scope.id)
      .where("path", "like", `${prefix}%`)
      .where("deleted_at", "is", null)
      .orderBy("path", "asc")
      .execute();

    return rows.map((row) => ({
      path: row.path,
      content: row.content_md,
      metadata: {
        kind: row.kind,
        scope: { type: row.scope_type, id: row.scope_id },
        version: row.version,
        writable: row.writable_by_agent,
        size: row.content_md?.length ?? 0,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    }));
  }

  private hash(content: string): string {
    const crypto = require("crypto");
    return crypto.createHash("sha256").update(content).digest("hex");
  }
}
```

---

### ObjectStorageBackend

```typescript
// ─── R2 / S3-backed large files ───

interface ObjectStore {
  put(key: string, content: Buffer, options?: PutOptions): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  deleteAfter(key: string, ttlSeconds: number): Promise<void>;
  generateDownloadUrl(key: string, options?: UrlOptions): Promise<string>;
}

interface PutOptions {
  contentType?: string;
  metadata?: Record<string, string>;
  ttlDays?: number;
}

interface UrlOptions {
  expiresIn: number; // seconds
}

class ObjectStorageBackend implements StorageBackend {
  constructor(
    private objectStore: ObjectStore,
    private config: { prefix: string },
  ) {}

  private buildKey(path: string, scope: ScopeRef): string {
    return `${this.config.prefix}${scope.id}/${path}`;
  }

  async read(path: string, scope: ScopeRef): Promise<FileEntry | null> {
    const key = this.buildKey(path, scope);
    const blob = await this.objectStore.get(key);
    if (!blob) return null;

    return {
      path,
      content: blob.toString("utf-8"),
      metadata: {
        kind: "artifact",
        scope,
        version: 1,
        writable: false,
        size: blob.length,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
  }

  async write(
    path: string,
    content: string,
    scope: ScopeRef,
    _options?: WriteOptions,
  ): Promise<FileEntry> {
    const key = this.buildKey(path, scope);
    await this.objectStore.put(key, Buffer.from(content));

    return {
      path,
      content,
      metadata: {
        kind: "artifact",
        scope,
        version: 1,
        writable: false,
        size: content.length,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
  }

  async delete(path: string, scope: ScopeRef): Promise<void> {
    const key = this.buildKey(path, scope);
    await this.objectStore.delete(key);
  }

  async list(_prefix: string, _scope: ScopeRef): Promise<FileEntry[]> {
    // Object storage doesn't support directory listing well
    // Use Postgres metadata table instead (agent_artifacts)
    throw new Error("Use agent_artifacts metadata table for listing");
  }
}
```

---

### VectorStore

```typescript
// ─── Vector index for semantic recall ───

interface VectorStore {
  search(request: VectorSearchRequest): Promise<VectorSearchResult[]>;
  insert(chunk: VectorChunk): Promise<void>;
  deleteByField(field: string, value: string): Promise<void>;
  embed(text: string): Promise<number[]>;
}

interface VectorSearchRequest {
  embedding: number[];
  filter?: {
    tenantId?: string;
    sourceRunId?: string;
  };
  topK: number;
  minScore: number;
}

interface VectorSearchResult {
  id: string;
  chunkText: string;
  score: number;          // cosine similarity or distance
  metadata: {
    tenantId: string;
    sourcePath: string;
    sourceRunId?: string;
    chunkIndex: number;
  };
}

interface VectorChunk {
  id: string;
  text: string;
  embedding: number[];
  metadata: Record<string, any>;
}

// ─── pgvector implementation ───
class PgVectorStore implements VectorStore {
  constructor(
    private db: PostgresClient,
    private config: { embeddingDimensions: number },
  ) {}

  async search(request: VectorSearchRequest): Promise<VectorSearchResult[]> {
    const embeddingStr = `[${request.embedding.join(",")}]`;

    let query = this.db
      .selectFrom("memory_chunks")
      .select([
        "id",
        "chunk_text",
        this.db.raw(`cosine_distance(embedding, '${embeddingStr}') as distance`),
        "source_path",
        "source_run_id",
        "chunk_index",
      ]);

    if (request.filter?.tenantId) {
      query = query.where("tenant_id", "=", request.filter.tenantId);
    }

    const results = await query
      .orderBy("distance", "asc")
      .limit(request.topK)
      .execute();

    return results
      .filter(r => (1 - Number(r.distance)) >= request.minScore)
      .map(r => ({
        id: r.id,
        chunkText: r.chunk_text,
        score: 1 - Number(r.distance),
        metadata: {
          tenantId: request.filter?.tenantId ?? "",
          sourcePath: r.source_path,
          sourceRunId: r.source_run_id,
          chunkIndex: r.chunk_index,
        },
      }));
  }

  async insert(chunk: VectorChunk): Promise<void> {
    const embeddingStr = `[${chunk.embedding.join(",")}]`;

    await this.db
      .insertInto("memory_chunks")
      .values({
        id: chunk.id,
        tenant_id: chunk.metadata.tenantId,
        source_path: chunk.metadata.sourcePath,
        source_run_id: chunk.metadata.sourceRunId,
        chunk_index: chunk.metadata.chunkIndex,
        chunk_text: chunk.text,
        embedding: this.db.raw(embeddingStr),
      })
      .execute();
  }

  async deleteByField(field: string, value: string): Promise<void> {
    await this.db
      .deleteFrom("memory_chunks")
      .where(field, "=", value)
      .execute();
  }

  async embed(text: string): Promise<number[]> {
    // Call embedding model API
    // e.g., POST /v1/embeddings with model text-embedding-3-small
    // In production, batch multiple texts for efficiency
    const response = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.embeddingApiKey}`,
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: text,
      }),
    });

    const data = await response.json();
    return data.data[0].embedding;
  }
}
```

---

### VaultStore

```typescript
// ─── Secrets vault — never exposed to agents via VFS ───

interface VaultStore {
  read Secret Store Only };
  // Not a StorageBackend — secrets don't go through VFS.
  // Secrets are injected as environment variables at sandbox creation.
}

// The vault is accessed directly by the control plane, never by the agent.
class SecretVault {
  constructor(
    private encryption: EncryptionService,
    private db: D1Database | PostgresClient,
  ) {}

  async resolveForRun(runContext: RunContext): Promise<ResolvedSecrets> {
    // Resolve which secrets apply to this run (by scope inheritance)
    // Decrypt only those scoped to the run's environment
    // Return as env-var pairs, not as files
    const secretRows = await this.db
      .selectFrom("secret_values")
      .selectAll()
      .where("tenant_id", "=", runContext.tenantId)
      .where("scope_type", "in", ["org", "repo", "environment"])
      .execute();

    const resolved: Record<string, string> = {};
    for (const row of secretRows) {
      if (this.secretApplies(row, runContext)) {
        resolved[row.name] = await this.encryption.decrypt(
          row.encrypted_value,
          runContext.tenantId,
        );
      }
    }

    return resolved;
  }

  private secretApplies(
    secret: { scope_type: string; scope_id: string },
    context: RunContext,
  ): boolean {
    // Check scope inheritance chain
    switch (secret.scope_type) {
      case "org":
        return secret.scope_id === context.orgId;
      case "repo":
        return secret.scope_id === context.repoId;
      case "environment":
        return secret.scope_id === context.environmentId;
      default:
        return false;
    }
  }
}
```

---

## Layer 4 — Factory: Building All Backends

```typescript
// ─── Wire everything together ───

interface StorageLayer {
  backends: {
    db: DbStorageBackend;
    object: ObjectStorageBackend;
    vector: VectorStore;
    vault: SecretVault;
  };
  vfs: VirtualFileSystem;
  policies: PolicyEngine;
  memories: MemorySystem;
  skills: SkillRegistry;
  artifacts: ArtifactStore;
}

function createStorageLayer(config: AppConfig, runContext: RunContext): StorageLayer {
  // 1. Create each backend
  const dbBackend = new DbStorageBackend(config.postgres, {
    tableName: "agent_files",
  });

  const objectBackend = new ObjectStorageBackend(config.objectStore, {
    prefix: `artifacts/${runContext.tenantId}/`,
  });

  const vectorStore = new PgVectorStore(config.postgres, {
    embeddingDimensions: 1536,
  });

  const vault = new SecretVault(
    new AesGcmEncryption(config.encryptionKey),
    config.d1,
  );

  // 2. Create scope resolver (needs tenant/repo/env data)
  const scopeResolver = new ScopeResolverImpl(
    new TenantStore(config.postgres),
    new RepoStore(config.postgres),
    new EnvironmentStore(config.postgres),
  );

  // 3. Create VFS with routing
  const vfs = createVfs(runContext, {
    dbBackend,
    objectBackend,
    vaultBackend: vault as any, // not exposed to agent
    scopeResolver,
    tenantStore: new TenantStore(config.postgres),
    repoStore: new RepoStore(config.postgres),
    envStore: new EnvironmentStore(config.postgres),
  });

  // 4. Create domain subsystems
  const policies = new PolicyEngineImpl(vfs, { strictMode: true, defaultEffect: "deny" });
  const memories = new MemorySystemImpl(vfs, vectorStore, config.d1, {
    autoApproveThreshold: 0.85,
    maxRecallResults: 5,
  });
  const skills = new SkillRegistryImpl(vfs, new SimpleSkillIndex(), config.d1);
  const artifacts = new ArtifactStoreImpl(config.objectStore, config.d1, {
    retentionDays: {
      terminal_log: 30,
      diff: 90,
      patch: 90,
      screenshot: 14,
      trace: 7,
      bundle: 7,
      setup_log: 7,
      test_output: 30,
      eval_report: 90,
    },
    exportTtlDays: 7,
    maxExportSize: 500 * 1024 * 1024, // 500 MB
  });

  return { backends: { db: dbBackend, object: objectBackend, vector: vectorStore, vault }, vfs, policies, memories, skills, artifacts };
}
```

---

## Layer 5 — Adding a New Backend: GitBackend Example

```typescript
// ─── Example: Git-backed storage for policies ───
// Illustrates how easy it is to add a backend.

class GitStorageBackend implements StorageBackend {
  constructor(
    private git: GitClient,
    private config: {
      repoUrl: string;
      branch: string;
      basePath: string; // e.g., ".agent/policies/"
    },
  ) {}

  async read(path: string, _scope: ScopeRef): Promise<FileEntry | null> {
    const gitPath = path.replace("/policies/", this.config.basePath);
    try {
      const content = await this.git.getFileContent(
        this.config.repoUrl,
        this.config.branch,
        gitPath,
      );
      return {
        path,
        content,
        metadata: {
          kind: "policy",
          scope: { type: "repo", id: "git" },
          version: 1,
          writable: false,
          size: content.length,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      };
    } catch {
      return null; // file not in git
    }
  }

  async write(path: string, content: string, scope: ScopeRef, options?: WriteOptions): Promise<FileEntry> {
    const gitPath = path.replace("/policies/", this.config.basePath);
    await this.git.createOrUpdateFile(
      this.config.repoUrl,
      this.config.branch,
      gitPath,
      content,
      options?.changeSummary ?? "Update policy via agent platform",
    );

    return {
      path,
      content,
      metadata: {
        kind: "policy",
        scope,
        version: 1,
        writable: false,
        size: content.length,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    };
  }

  async delete(path: string, _scope: ScopeRef): Promise<void> {
    const gitPath = path.replace("/policies/", this.config.basePath);
    await this.git.deleteFile(this.config.repoUrl, this.config.branch, gitPath);
  }

  async list(prefix: string, _scope: ScopeRef): Promise<FileEntry[]> {
    const gitPrefix = prefix.replace("/policies/", this.config.basePath);
    const files = await this.git.listDirectory(
      this.config.repoUrl,
      this.config.branch,
      gitPrefix,
    );
    return files.map(f => ({
      path: f.path,
      content: "", // not loaded until read
      metadata: {
        kind: "policy",
        scope: { type: "repo", id: "git" },
        version: 1,
        writable: false,
        size: f.size,
        createdAt: f.createdAt,
        updatedAt: f.updatedAt,
      },
    }));
  }
}

// Wiring:
// const gitBackend = new GitStorageBackend(gitClient, {
//   repoUrl: "acme/agent-policies",
//   branch: "main",
//   basePath: ".agent/policies/",
// });
//
// Add to VFS routes:
// {
//   prefix: "/policies/",
//   backend: gitBackend,
//   agentPermissions: ["read"],
//   ttl: 300,
//   allowInheritance: true,
// },
```
