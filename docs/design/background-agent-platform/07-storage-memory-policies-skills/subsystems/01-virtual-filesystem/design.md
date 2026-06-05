# Virtual Filesystem (VFS) — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
  Agent calls:
    read_file("/policies/security.md")
    write_file("/memories/proposed/lesson.md", "...")
    list_dir("/skills/")
                          │
                          ▼
              ┌───────────────────────┐
              │   VirtualFileSystem   │
              │                       │
              │  1. Parse path        │
              │  2. Resolve scope     │
              │  3. Match route       │
              │  4. Check permissions │
              │  5. Check cache       │
              │  6. Delegate to       │
              │     StorageBackend    │
              │  7. Return FileEntry  │
              └───────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
       StorageBackend           ScopeResolver
       (reads/writes data)      (resolves tenant,
                                 org, repo, env)
```

**The VFS is the agent's only window into durable storage.** Everything — policies, memories, skills, artifacts — goes through this single abstraction so the agent never knows about databases, object stores, or vectors.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: the VFS in one function

def vfs_read(path, run_context):
    # 1. Which backend handles this path prefix?
    route = match_route(path)          # /policies/* → DbBackend

    # 2. Who is this run for?
    scope = resolve_scope(
        tenant=run_context.tenant_id,
        repo=run_context.repo_id,
        env=run_context.environment_id
    )

    # 3. Can this agent do this?
    if "read" not in route.permissions:
        deny("Agent cannot read", path)

    # 4. Is it cached?
    cache_key = f"{scope}:{path}"
    if cache.has(cache_key):
        return cache.get(cache_key)

    # 5. Fetch from backend
    entry = route.backend.read(path, scope)
    if entry is None:
        # Try parent scope (inheritance)
        entry = try_parent_scopes(path, scope)

    # 6. Cache and return
    cache.set(cache_key, entry, ttl=route.ttl)
    return entry
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Core interface ───
interface VirtualFileSystem {
  read(path: string): Promise<FileEntry>;
  write(path: string, content: string, options?: WriteOptions): Promise<FileEntry>;
  delete(path: string): Promise<void>;
  list(prefix: string): Promise<FileEntry[]>;
}

// ─── Route table entry ───
interface VfsRoute {
  prefix: string;                    // e.g., "/policies/"
  backend: StorageBackend;           // where data lives
  agentPermissions: ("read" | "write")[];
  ttl: number;                       // cache TTL in seconds
  allowInheritance: boolean;         // try parent scopes?
}

// ─── Scope resolver — resolves who this run is for ───
interface ScopeResolver {
  resolve(runContext: RunContext): Promise<ResolvedScope>;
}

interface ResolvedScope {
  tenantId: string;
  orgId: string | null;
  teamId: string | null;
  repoId: string | null;
  environmentId: string | null;
  userId: string | null;
  runId: string;

  // Pre-computed scope chain: nearest ancestor first
  chain: ScopeRef[];
}

interface ScopeRef {
  type: "platform" | "org" | "team" | "repo" | "environment" | "user" | "agent" | "run";
  id: string;
}

// ─── Implementation ───
class VirtualFilesystemImpl implements VirtualFileSystem {
  constructor(
    private routes: VfsRoute[],
    private scopeResolver: ScopeResolver,
    private cache: VfsCache,
    private runContext: RunContext,
  ) {}

  async read(path: string): Promise<FileEntry> {
    const route = this.matchRoute(path);
    const scope = await this.scopeResolver.resolve(this.runContext);
    const cacheKey = this.buildCacheKey(scope, path);

    // 1. Check cache
    const cached = await this.cache.get(cacheKey);
    if (cached) return cached;

    // 2. Check agent can read this prefix
    if (!route.agentPermissions.includes("read")) {
      throw new PermissionError(`Agent cannot read ${path}`);
    }

    // 3. Try reading, with scope inheritance
    let entry: FileEntry | null = null;
    const scopesToTry = route.allowInheritance
      ? scope.chain
      : [scope.chain[0]];

    for (const s of scopesToTry) {
      entry = await route.backend.read(path, s);
      if (entry) break;
    }

    if (!entry) {
      throw new NotFoundError(`No file at ${path} for this scope`);
    }

    // 4. Populate cache
    await this.cache.set(cacheKey, entry, route.ttl);

    return entry;
  }

  async write(path: string, content: string, options?: WriteOptions): Promise<FileEntry> {
    const route = this.matchRoute(path);

    if (!route.agentPermissions.includes("write")) {
      throw new PermissionError(`Agent cannot write to ${path}`);
    }

    const scope = await this.scopeResolver.resolve(this.runContext);
    const writeScope = this.pickWriteScope(scope, path, options);

    const entry = await route.backend.write(path, content, writeScope);

    // Invalidate cache for this path
    const cacheKey = this.buildCacheKey(scope, path);
    await this.cache.delete(cacheKey);

    return entry;
  }

  // ─── Private helpers ───

  private matchRoute(path: string): VfsRoute {
    // Longest prefix match
    const sorted = [...this.routes].sort((a, b) =>
      b.prefix.length - a.prefix.length
    );
    for (const route of sorted) {
      if (path.startsWith(route.prefix)) return route;
    }
    throw new ConfigurationError(`No route for path: ${path}`);
  }

  private buildCacheKey(scope: ResolvedScope, path: string): string {
    return `${scope.tenantId}:${path}`;
  }

  private pickWriteScope(
    scope: ResolvedScope,
    path: string,
    options?: WriteOptions,
  ): ScopeRef {
    // Proposed memories go to the run scope
    if (path.startsWith("/memories/proposed/")) {
      return { type: "run", id: scope.runId };
    }
    // User memories
    if (path.startsWith("/memories/user/")) {
      return { type: "user", id: scope.userId! };
    }
    // Default: write to repo scope
    return { type: "repo", id: scope.repoId! };
  }
}

// ─── Error types ───
class PermissionError extends Error {
  constructor(msg: string) { super(msg); this.name = "PermissionError"; }
}
class NotFoundError extends Error {
  constructor(msg: string) { super(msg); this.name = "NotFoundError"; }
}
class ConfigurationError extends Error {
  constructor(msg: string) { super(msg); this.name = "ConfigurationError"; }
}
```

---

## Layer 4 — Scope Inheritance Algorithm (Close to Real Code)

```typescript
// ─── Scope resolution — determines the scope chain for a run ───
class ScopeResolverImpl implements ScopeResolver {
  constructor(
    private tenantStore: TenantStore,
    private repoStore: RepoStore,
    private envStore: EnvironmentStore,
  ) {}

  async resolve(runContext: RunContext): Promise<ResolvedScope> {
    // Build the inheritance chain from most specific to most general.
    // The VFS tries them in order and returns the first match.
    const chain: ScopeRef[] = [];

    // Most specific first
    if (runContext.environmentId) {
      chain.push({ type: "environment", id: runContext.environmentId });
    }
    if (runContext.repoId) {
      chain.push({ type: "repo", id: runContext.repoId });
    }
    // Resolve team from repo membership
    const repo = await this.repoStore.get(runContext.repoId!);
    if (repo?.teamId) {
      chain.push({ type: "team", id: repo.teamId });
    }
    // Resolve org from tenant
    const tenant = await this.tenantStore.get(runContext.tenantId);
    if (tenant?.orgId) {
      chain.push({ type: "org", id: tenant.orgId });
    }
    // Platform is always last (global defaults)
    chain.push({ type: "platform", id: "default" });

    return {
      tenantId: runContext.tenantId,
      orgId: tenant?.orgId ?? null,
      teamId: repo?.teamId ?? null,
      repoId: runContext.repoId ?? null,
      environmentId: runContext.environmentId ?? null,
      userId: runContext.userId ?? null,
      runId: runContext.runId,
      chain,
    };
  }
}
```

---

## Layer 5 — Wiring: How the VFS Connects to Everything

```typescript
// ─── Construction site: wiring VFS to backends ───
function createVfs(runContext: RunContext, deps: Deps): VirtualFileSystem {
  const scopeResolver = new ScopeResolverImpl(
    deps.tenantStore,
    deps.repoStore,
    deps.envStore,
  );

  const routes: VfsRoute[] = [
    {
      prefix: "/workspace/",
      backend: new SandboxDiskBackend(runContext.sandboxId),
      agentPermissions: ["read", "write"],
      ttl: 0, // no caching for workspace (ephemeral)
      allowInheritance: false,
    },
    {
      prefix: "/policies/",
      backend: deps.dbBackend,
      agentPermissions: ["read"],
      ttl: 300, // 5 min cache
      allowInheritance: true, // fall back up the scope chain
    },
    {
      prefix: "/memories/",
      backend: deps.dbBackend,
      agentPermissions: ["read", "write"], // write = propose only
      ttl: 60, // 1 min (recency-sensitive)
      allowInheritance: true,
    },
    {
      prefix: "/skills/",
      backend: deps.dbBackend,
      agentPermissions: ["read"],
      ttl: 3600, // 1 hour (rarely changes)
      allowInheritance: true,
    },
    {
      prefix: "/artifacts/",
      backend: deps.objectBackend,
      agentPermissions: ["write"], // agent writes, humans read
      ttl: 0,
      allowInheritance: false,
    },
    {
      prefix: "/runs/",
      backend: deps.dbBackend,
      agentPermissions: ["read"], // append-only writes go via event stream
      ttl: 60,
      allowInheritance: false,
    },
    {
      prefix: "/secrets/",
      backend: deps.vaultBackend,
      agentPermissions: [], // never directly accessible
      ttl: 0,
      allowInheritance: false,
    },
  ];

  return new VirtualFilesystemImpl(
    routes,
    scopeResolver,
    new VfsCache({ defaultTtl: 300 }),
    runContext,
  );
}
```

---

## VFS Cache Design

```typescript
interface VfsCache {
  get(key: string): Promise<FileEntry | null>;
  set(key: string, entry: FileEntry, ttl: number): Promise<void>;
  delete(key: string): Promise<void>;
  invalidateByPrefix(prefix: string): Promise<void>; // on policy edit
}

class VfsCacheImpl implements VfsCache {
  // In-memory Map with TTL. Per-sandbox, so no cross-tenant leak.
  private store = new Map<string, { entry: FileEntry; expiresAt: number }>();

  constructor(private config: { defaultTtl: number }) {}

  async get(key: string): Promise<FileEntry | null> {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return hit.entry;
  }

  async set(key: string, entry: FileEntry, ttl?: number): Promise<void> {
    this.store.set(key, {
      entry,
      expiresAt: Date.now() + (ttl ?? this.config.defaultTtl) * 1000,
    });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async invalidateByPrefix(prefix: string): Promise<void> {
    for (const key of this.store.keys()) {
      if (key.includes(prefix)) this.store.delete(key);
    }
  }
}
```
