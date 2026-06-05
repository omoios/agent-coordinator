# Memory System — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
What the agent learns from runs — made durable.

                    Agent proposes
                    lessons from run
                          │
                          ▼
               ┌──────────────────────┐
               │    MemorySystem      │
               │                      │
               │  propose() ────────→ memory_candidate (pending)
               │  approve() ────────→ agent_files (kind=memory)
               │  reject() ─────────→ candidate (rejected)
               │  recall() ─────────→ semantic search → top results
               └──────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
      ┌──────────────┐      ┌────────────────┐
      │   VFS        │      │  Vector Store  │
      │ (/memories/) │      │  (embeddings)  │
      └──────────────┘      └────────────────┘
```

**Memory is durable, inspectable, and searchable.** The markdown is canonical; the vector index is the recall layer.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: the memory lifecycle

def propose_memory(run, lesson):
    # Agent suggests saving a lesson
    candidate = create_candidate(
        run_id=run.id,
        path=f"/memories/repo/{slugify(lesson.title)}.md",
        content=lesson.markdown,
        reason=lesson.why_important,
        status="pending"
    )
    notify_humans(f"New memory candidate from run {run.id}")


def approve_memory(candidate_id, reviewer):
    candidate = get_candidate(candidate_id)
    candidate.status = "approved"

    # Write to durable storage
    file = vfs.write(
        path=candidate.path,
        content=candidate.content,
        scope=candidate.scope
    )

    # Index for semantic recall
    chunks = chunk_text(candidate.content)
    for chunk in chunks:
        embedding = embed(chunk.text)
        vector_store.insert(
            id=chunk.id,
            text=chunk.text,
            embedding=embedding,
            metadata={
                "source_file": file.path,
                "scope": candidate.scope
            }
        )

    return file


def recall(query, scope):
    # Semantic search over approved memories
    query_embedding = embed(query)
    results = vector_store.search(
        query_embedding,
        filter={"scope_type": scope.type, "scope_id": scope.id},
        top_k=5
    )
    return results
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Core types ───

interface MemoryCandidate {
  id: string;
  tenantId: string;
  runId: string;
  proposedPath: string;
  proposedContentMd: string;
  reason: string;
  sourceEvents: string[];            // event IDs that triggered this
  status: "pending" | "approved" | "rejected" | "escalated";
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

interface RecalledMemory {
  file: FileEntry;
  relevance: number;                 // 0.0 – 1.0 similarity score
  matchedChunk: string;              // the text that matched
  sourceRunId: string | null;
}

interface RecallQuery {
  text: string;                      // what the agent is asking
  scope: ScopeRef;                   // tenant/repo context
  maxResults: number;
  minRelevance: number;              // threshold
}

// ─── MemorySystem interface ───

interface MemorySystem {
  propose(candidate: NewMemoryCandidate): Promise<MemoryCandidate>;
  approve(candidateId: string, reviewer: Reviewer): Promise<FileEntry>;
  reject(candidateId: string, reviewer: Reviewer): Promise<void>;
  recall(query: RecallQuery): Promise<RecalledMemory[]>;
  listCandidates(filter?: CandidateFilter): Promise<MemoryCandidate[]>;
  delete(path: string): Promise<void>;  // GDPR / user-requested
}

// ─── Implementation ───

class MemorySystemImpl implements MemorySystem {
  constructor(
    private vfs: VirtualFileSystem,
    private vectorStore: VectorStore,
    private db: D1Database | PostgresClient,
    private config: {
      autoApproveThreshold: number;    // 0-1, if relevance > this, auto-approve
      maxRecallResults: number;
    },
  ) {}

  async propose(candidate: NewMemoryCandidate): Promise<MemoryCandidate> {
    // 1. Write as proposed memory to VFS
    await this.vfs.write(
      candidate.proposedPath,
      candidate.proposedContentMd,
      { scope: { type: "run", id: candidate.runId } },
    );

    // 2. Insert candidate record
    const record: MemoryCandidate = {
      id: generateId("mem_candidate"),
      tenantId: candidate.tenantId,
      runId: candidate.runId,
      proposedPath: candidate.proposedPath,
      proposedContentMd: candidate.proposedContentMd,
      reason: candidate.reason,
      sourceEvents: candidate.sourceEvents ?? [],
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date(),
    };

    await this.db
      .insertInto("memory_candidates")
      .values(record)
      .execute();

    // 3. Check auto-approval
    if (await this.shouldAutoApprove(candidate)) {
      return this.approve(record.id, { type: "system", id: "auto_approver" });
    }

    return record;
  }

  async approve(candidateId: string, reviewer: Reviewer): Promise<FileEntry> {
    const candidate = await this.getCandidateOrThrow(candidateId);

    // 1. Update status
    await this.db
      .updateTable("memory_candidates")
      .set({
        status: "approved",
        reviewedBy: reviewer.id,
        reviewedAt: new Date(),
      })
      .where("id", "=", candidateId)
      .execute();

    // 2. Promote to durable memory (move from run scope to repo scope)
    const promotedPath = candidate.proposedPath.replace(
      "/memories/proposed/",
      "/memories/repo/",
    );

    const file = await this.vfs.write(
      promotedPath,
      candidate.proposedContentMd,
      {
        scope: { type: "repo", id: this.extractRepoId(candidate) },
        kind: "memory",
        writableByAgent: false,          // once approved, read-only for agents
      },
    );

    // 3. Index for semantic recall
    await this.indexMemory(file);

    return file;
  }

  async reject(candidateId: string, reviewer: Reviewer): Promise<void> {
    await this.db
      .updateTable("memory_candidates")
      .set({
        status: "rejected",
        reviewedBy: reviewer.id,
        reviewedAt: new Date(),
      })
      .where("id", "=", candidateId)
      .execute();

    // Optionally clean up the proposed file
    const candidate = await this.getCandidateOrThrow(candidateId);
    await this.vfs.delete(candidate.proposedPath);
  }

  async recall(query: RecallQuery): Promise<RecalledMemory[]> {
    // 1. Embed the query
    const queryEmbedding = await this.embed(query.text);

    // 2. Search vector index
    const results = await this.vectorStore.search({
      embedding: queryEmbedding,
      filter: {
        tenantId: query.scope.id,
      },
      topK: query.maxResults,
      minScore: query.minRelevance,
    });

    // 3. Fetch full file content for each hit
    const memories: RecalledMemory[] = [];
    for (const result of results) {
      const file = await this.vfs.read(result.metadata.sourcePath);
      memories.push({
        file,
        relevance: result.score,
        matchedChunk: result.chunkText,
        sourceRunId: result.metadata.sourceRunId,
      });
    }

    return memories;
  }

  async delete(path: string): Promise<void> {
    // GDPR / user-requested deletion
    await this.vfs.delete(path);

    // Also remove from vector index
    await this.vectorStore.deleteByField("sourcePath", path);
  }

  async listCandidates(filter?: CandidateFilter): Promise<MemoryCandidate[]> {
    let query = this.db.selectFrom("memory_candidates").selectAll();

    if (filter?.status) query = query.where("status", "=", filter.status);
    if (filter?.runId) query = query.where("runId", "=", filter.runId);
    if (filter?.tenantId) query = query.where("tenantId", "=", filter.tenantId);

    return query.orderBy("createdAt", "desc").limit(50).execute();
  }

  // ─── Private ───

  private async shouldAutoApprove(
    candidate: NewMemoryCandidate,
  ): Promise<boolean> {
    // Low-risk, factual memories auto-approve.
    // Heuristic: short, no sensitive patterns, from a successful run.
    const isShort = candidate.proposedContentMd.length < 500;
    const noSecrets = !containsSecretPatterns(candidate.proposedContentMd);
    const factual = /^(this repo uses|the setup requires|tests use)/i
      .test(candidate.proposedContentMd);

    return (isShort && noSecrets && factual)
      ? Math.random() < this.config.autoApproveThreshold
      : false;
  }

  private async indexMemory(file: FileEntry): Promise<void> {
    const chunks = this.chunkText(file.content);

    for (const chunk of chunks) {
      const embedding = await this.embed(chunk.text);

      await this.vectorStore.insert({
        id: generateId("mem_chunk"),
        text: chunk.text,
        embedding,
        metadata: {
          tenantId: file.metadata.scope.id,
          sourcePath: file.path,
          sourceRunId: chunk.sourceRunId,
          chunkIndex: chunk.index,
        },
      });
    }
  }

  private chunkText(text: string): { text: string; index: number; sourceRunId?: string }[] {
    // Simple chunking: split by headings, 512 token target
    // In production, use a proper text splitter
    const chunks: { text: string; index: number }[] = [];
    const sections = text.split(/(?=^## )/m);

    for (let i = 0; i < sections.length; i++) {
      if (sections[i].trim()) {
        chunks.push({ text: sections[i].trim(), index: i });
      }
    }

    return chunks.length > 0 ? chunks : [{ text, index: 0 }];
  }

  private async embed(text: string): Promise<number[]> {
    // Call embedding model (e.g., text-embedding-3-small)
    // In production, batch embeddings for efficiency
    return this.vectorStore.embed(text);
  }

  private async getCandidateOrThrow(id: string): Promise<MemoryCandidate> {
    const candidate = await this.db
      .selectFrom("memory_candidates")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();

    if (!candidate) {
      throw new NotFoundError(`Memory candidate ${id} not found`);
    }
    return candidate;
  }

  private extractRepoId(candidate: MemoryCandidate): string {
    // Parse repo ID from the proposed path or run context
    // e.g., /memories/repo/known-issues.md → look up from run
    return candidate.runId; // simplified; real version queries run metadata
  }
}
```

---

## Layer 4 — Recall Pipeline (Detailed)

When the agent starts a task, the Memory System pre-fetches relevant memories:

```typescript
// ─── Run setup: pre-fetch relevant memories ───
class RunMemoryPrep {
  constructor(private memorySystem: MemorySystem) {}

  async prepareContext(runContext: RunContext): Promise<MemoryContext> {
    // 1. Semantic recall from the task description
    const semantic = await this.memorySystem.recall({
      text: runContext.task,
      scope: { type: "repo", id: runContext.repoId },
      maxResults: 5,
      minRelevance: 0.7,
    });

    // 2. Also recall from similar past runs
    const fromRuns = await this.memorySystem.recall({
      text: runContext.task,
      scope: { type: "tenant", id: runContext.tenantId },
      maxResults: 3,
      minRelevance: 0.6,
    });

    // 3. Combine and deduplicate
    const all = [...semantic, ...fromRuns];
    const unique = all.filter(
      (m, i) => all.findIndex(x => x.file.path === m.file.path) === i,
    );

    // 4. Make recalled memories available at a VFS path
    return {
      memories: unique,
      summary: unique.map(m => ({
        path: m.file.path,
        relevance: m.relevance,
        snippet: m.matchedChunk.slice(0, 200),
      })),
    };
  }
}
```

The recalled memories are written to a special VFS path:
```
/memories/recalled/current-run.md
```

So the agent can reference them like any other file:
```
Agent: "I see from the recalled memories that this repo uses pnpm
       and the auth tests have a known ms-vs-seconds issue."
```

---

## Layer 5 — Wiring: Memory System ↔ Other Subsystems

```
┌──────────────────────────────────────────────────────────────────┐
│                     How it all connects                          │
│                                                                  │
│  Run Start:                                                      │
│    Eval System (08)  ──registers compliance eval──→ MemorySystem │
│    MemorySystem     ──pre-fetches recall──────→ Agent's context  │
│                                                                  │
│  During Run:                                                      │
│    Agent      ──reads──→ VFS (/memories/) ←─── MemorySystem     │
│    PolicyEngine ──checks──→ ComplianceResult   (may trigger      │
│                                              memory proposal)    │
│                                                                  │
│  Run End:                                                         │
│    Agent      ──proposes──→ MemorySystem ──creates──→ candidate  │
│    EvalSystem ──evaluates──→ triggers auto-approval?             │
│    MemorySystem ──indexes──→ VectorStore for future recall       │
│                                                                  │
│  UI:                                                              │
│    Chat page    ──shows──→ "This run has N memory candidates"    │
│    Agent Rules  ──edits──→ approved memory files                 │
│    Run History  ──shows──→ what was learned                      │
└──────────────────────────────────────────────────────────────────┘
```
