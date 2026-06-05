# Storage, Memory, Policies & Skills — System Architecture

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

> **Design level**: Elaborated from the skeletal section-07 docs plus ChatGPT design history.
> **Reading order**: README → subsystems/01 (VFS) → 02 (Policies) → 03 (Memory) → 04 (Skills) → 05 (Artifacts) → 06 (Backends)
> **Organization style**: Each subsystem has `design.md` (layered from flat diagram to near-real code) and `examples.md` (usage scenarios).

---

## Layer 1 — What It Is (One Diagram)

```
                    ┌──────────────────────────────────────────────────┐
                    │              Virtual Filesystem (VFS)            │
                    │  The agent's window into durable storage         │
                    └──────────────────────────────────────────────────┘
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        │              │              │              │              │
        ▼              ▼              ▼              ▼              ▼
  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────┐
  │ Policies │  │ Memories │  │  Skills  │  │  Runs    │  │Artifacts │
  │ read-only│  │read+propo│  │ read-only│  │  + Events│  │ write+   │
  │          │  │se+writable│  │          │  │          │  │ redact   │
  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘  └────┬─────┘
       │              │              │              │              │
       ▼              ▼              ▼              ▼              ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │                        Storage Backends                           │
  │                                                                   │
  │  Postgres (files)  ObjectStore (blobs)  Vector (recall)  Vault   │
  └──────────────────────────────────────────────────────────────────┘
```

**The agent** asks for `/policies/security.md`.
**The VFS** figures out which tenant, which scope, which backend.
**The backend** serves the content.
**The agent** never knows where data lives.

---

## Layer 2 — System Interaction (All Interfaces)

This is the complete wiring diagram. Every arrow is an interface defined in a subsystem below.

```
                    ┌──────────────────────┐
                    │    Agent Sandbox      │
                    │  (OpenCode / Codex)   │
                    └──────────┬───────────┘
                               │ read("/policies/...")
                               │ write("/memories/...")
                               ▼
                    ┌──────────────────────┐
                    │   VirtualFileSystem   │  ← subsystem/01
                    │                      │
                    │  routes by path       │
                    │  resolves scopes      │
                    │  enforces perms       │
                    │  caches results       │
                    └──┬───┬───┬───┬───┬───┘
                       │   │   │   │   │
          ┌────────────┘   │   │   │   └────────────┐
          ▼                ▼   ▼   ▼                ▼
   ┌──────────┐   ┌────────────┐   ┌──────────────────┐
   │  Policy   │   │   Memory   │   │  Artifact Store  │
   │  Engine   │   │   System   │   │                  │
   │          │   │            │   │  retention        │
   │resolve() │   │recall()    │   │  redact()         │
   │check()   │   │propose()   │   │  export()         │
   │conflicts │   │approve()   │   │  delete()         │
   └────┬─────┘   └─────┬──────┘   └───────┬──────────┘
        │               │                   │
        │    ┌──────────┘                   │
        │    │        ┌─────────────────────┘
        ▼    ▼        ▼
   ┌──────────────────────────────────────┐
   │         Storage Backends             │  ← subsystem/06
   │                                      │
   │  DbStorage    ObjectStorage         │
   │  VectorStore  VaultStore            │
   └──────────────────────────────────────┘
```

The control plane exposes one more interface **upward** to the UI:

```
   ┌──────────────────────┐
   │   Product Pages      │
   │   Chat / Rules /     │
   │   History / Diff /   │
   │   Start              │
   └──────────┬───────────┘
              │ reads/writes via API
              ▼
   ┌──────────────────────┐
   │   Control Plane API  │
   │                      │
   │   GET /policies/*    │
   │   POST /memories     │
   │   GET /skills        │
   │   GET /runs/:id      │
   └──────────┬───────────┘
              │ delegates to
              ▼
   ┌──────────────────────┐
   │    VirtualFileSystem │
   └──────────────────────┘
```

---

## Layer 3 — Data Flow: "What happens when an agent reads a policy"

```
Agent: read_file("/policies/security.md")
  │
  ▼
VirtualFileSystem.read("/policies/security.md")
  │
  ├── 1. Resolve scope:
  │     run.tenant_id    = "tenant_acme"
  │     run.repo_id      = "repo_web_app"
  │     run.environment  = "staging"
  │     → scope chain: platform → org:acme → repo:web-app → env:staging
  │
  ├── 2. Resolve backend:
  │     prefix /policies/ → DbStorageBackend
  │
  ├── 3. Resolve permissions:
  │     /policies/ → read-only for agents
  │
  ├── 4. Check cache:
  │     cache_key = "tenant_acme:policies:security.md"
  │     miss → proceed
  │
  ├── 5. Fetch from DB:
  │     SELECT * FROM agent_files
  │     WHERE tenant_id = 'tenant_acme'
  │       AND path = '/policies/security.md'
  │       AND kind = 'policy'
  │       AND (scope_type, scope_id) resolves via inheritance
  │     → finds org-level version, version 4
  │
  ├── 6. Populate cache:
  │     cache.set(cache_key, file_entry, TTL=300s)
  │
  └── 7. Return FileEntry:
      {
        path: "/policies/security.md",
        content: "# Security Policy\nNo production DB access...",
        metadata: {
          kind: "policy",
          scope: { type: "org", id: "org_acme" },
          version: 4,
          writable: false
        }
      }
```

---

## Layer 4 — All Subsystems (Quick Reference)

| # | Subsystem | Agent Can | Humans Can | Backend |
|---|---|---|---|---|
| 01 | **Virtual Filesystem** | Read/write files by path | Configure routing | Adapter pattern |
| 02 | **Policy Engine** | Read only | Write + version | DB-backed VFS |
| 03 | **Memory System** | Read + propose | Approve + promote | DB + Vector |
| 04 | **Skill Registry** | Read + activate | Publish + version | DB-backed VFS |
| 05 | **Artifact Store** | Write (append) | Read + export + delete | Object storage |
| 06 | **Storage Backends** | (transparent) | Configure backends | Varies |

---

## Layer 5 — Top-Level Interfaces (The Wiring)

These are the interfaces that connect everything. Every subsystem below implements one or more.

```typescript
// ─── The VFS — agent's single entry point ───
interface VirtualFileSystem {
  read(path: string): Promise<FileEntry>;
  write(path: string, content: string, options?: WriteOptions): Promise<FileEntry>;
  delete(path: string): Promise<void>;
  list(prefix: string): Promise<FileEntry[]>;
}

interface FileEntry {
  path: string;
  content: string;
  metadata: FileMetadata;
}

interface FileMetadata {
  kind: "policy" | "memory" | "skill" | "run_summary" | "artifact";
  scope: ScopeRef;
  version: number;
  writable: boolean;
  size: number;
  createdAt: Date;
  updatedAt: Date;
}

interface ScopeRef {
  type: "platform" | "org" | "team" | "repo" | "environment" | "user" | "agent" | "run";
  id: string;
}

// ─── Storage Backend — the VFS delegates here ───
interface StorageBackend {
  read(path: string, scope: ScopeRef): Promise<FileEntry | null>;
  write(path: string, content: string, scope: ScopeRef, options?: WriteOptions): Promise<FileEntry>;
  delete(path: string, scope: ScopeRef): Promise<void>;
  list(prefix: string, scope: ScopeRef): Promise<FileEntry[]>;
}

// ─── Policy Engine — resolves and checks ───
interface PolicyEngine {
  resolvePolicies(context: RunContext): Promise<ResolvedPolicy[]>;
  checkCompliance(change: ProposedChange, policies: ResolvedPolicy[]): Promise<ComplianceResult>;
  detectConflicts(policies: ResolvedPolicy[]): PolicyConflict[];
}

// ─── Memory System — learn and recall ───
interface MemorySystem {
  recall(query: RecallQuery): Promise<RecalledMemory[]>;
  propose(candidate: MemoryCandidate): Promise<void>;
  approve(candidateId: string, reviewer: Reviewer): Promise<FileEntry>;
  reject(candidateId: string, reviewer: Reviewer): Promise<void>;
}

// ─── Skill Registry — find and load ───
interface SkillRegistry {
  getSkill(name: string, version?: string): Promise<Skill | null>;
  listSkills(scope: ScopeRef): Promise<SkillSummary[]>;
  activateForTask(task: string, context: RunContext): Promise<ActivatedSkill[]>;
  publish(skill: NewSkill): Promise<Skill>;
}

// ─── Artifact Store — manage run outputs ───
interface ArtifactStore {
  store(artifact: NewArtifact): Promise<Artifact>;
  get(artifactId: string): Promise<Artifact | null>;
  list(runId: string, filter?: ArtifactFilter): Promise<Artifact[]>;
  delete(artifactId: string): Promise<void>;
  exportRun(runId: string): Promise<string>; // returns download URL
  redact(content: Buffer): Promise<RedactedContent>;
}
```

---

## Layer 6 — How Subsystems Wire Together (Construction)

```typescript
// ─── Factory / wiring code (near-real) ───
function createStorageLayer(config: StorageConfig): {
  vfs: VirtualFileSystem;
  policies: PolicyEngine;
  memories: MemorySystem;
  skills: SkillRegistry;
  artifacts: ArtifactStore;
} {
  // 1. Create backends
  const dbBackend = new DbStorageBackend(config.postgres);
  const objectBackend = new ObjectStorageBackend(config.objectStore);
  const vectorBackend = new VectorStore(config.vectorIndex);
  const vaultBackend = new VaultStore(config.secretsVault);

  // 2. Create the VFS with routing table
  const vfs = new VirtualFilesystemImpl({
    routes: [
      { prefix: "/workspace/", backend: new SandboxDiskBackend(), agentPerm: "rw" },
      { prefix: "/policies/",  backend: dbBackend,              agentPerm: "r"  },
      { prefix: "/memories/",  backend: dbBackend,              agentPerm: "r"  },
      { prefix: "/skills/",    backend: dbBackend,              agentPerm: "r"  },
      { prefix: "/artifacts/", backend: objectBackend,          agentPerm: "w"  },
      { prefix: "/secrets/",   backend: vaultBackend,           agentPerm: "none" },
    ],
    scopeResolver: new ScopeResolver(config.tenantStore),
    cache: new VfsCache({ ttl: 300 }),
  });

  // 3. Create domain subsystems (each wraps VFS + adds logic)
  const policies = new PolicyEngineImpl(vfs, config.policyRules);
  const memories = new MemorySystemImpl(vfs, vectorBackend, {
    autoApproveThreshold: 0.95,
  });
  const skills = new SkillRegistryImpl(vfs, config.skillIndex);
  const artifacts = new ArtifactStoreImpl(objectBackend, config.redactionRules);

  return { vfs, policies, memories, skills, artifacts };
}
```

---

## Directory Map

```
07-storage-memory-policies-skills/
├── README.md                          ← this file
├── subsystems/
│   ├── 01-virtual-filesystem/
│   │   ├── design.md                  ← VFS: routing, caching, scope resolution
│   │   └── examples.md                ← read/write/list scenarios
│   ├── 02-policy-engine/
│   │   ├── design.md                  ← resolution, inheritance, conflicts
│   │   └── examples.md
│   ├── 03-memory-system/
│   │   ├── design.md                  ← lifecycle, candidates, recall pipeline
│   │   └── examples.md
│   ├── 04-skill-registry/
│   │   ├── design.md                  ← storage, versioning, activation
│   │   └── examples.md
│   ├── 05-artifact-store/
│   │   ├── design.md                  ← retention, redaction, export/delete
│   │   └── examples.md
│   └── 06-storage-backends/
│       ├── design.md                  ← DB, Object, Vector, Vault adapters
│       └── examples.md
```

Each `design.md` uses the same layer structure:
1. **Flat diagram** — what it is in one picture
2. **Pseudocode** — the idea, simplified
3. **Near-real code** — TypeScript interfaces + logic
4. **Wiring** — how it connects to other subsystems

Each `examples.md` has:
1. **Basic usage** — single operation
2. **Complex scenario** — multi-step real-world flow
3. **Error/edge case** — what breaks and how
