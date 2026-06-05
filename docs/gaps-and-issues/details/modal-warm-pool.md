# Implementation Plan: Dead Warm Pool Code — `maintain_warm_pool()` and `cleanup_stale_pools()` Are Defined but Never Called

**Parent**: [2026 modal-warm-pool — warm_pool feature is dead code](../gaps-and-issues.md#2026-modal-warm-pool--warm_pool-feature-is-dead-code)

**Date**: 2026-06-04

---

## 1. Problem Summary

The `SandboxManager` class at `packages/modal-infra/src/sandbox/manager.py` defines a warm-pool subsystem that is **half-built and completely un-wired**:

| Component | Status | Lines |
|-----------|--------|-------|
| `_warm_pools: dict[str, list[SandboxHandle]]` | Initialized in `__init__`, never populated by any caller | 120 |
| `maintain_warm_pool()` | Defined — creates warm sandboxes via `warm_sandbox()` and adds to pool | 924–948 |
| `cleanup_stale_pools()` | Defined — terminates handles older than 30 min | 950–972 |
| `warm_sandbox()` | **IS called** (from `web_api.py:277` + `functions.py:143`) — pops from pool if populated, falls back to `create_sandbox()` | 679–712 |

**The contradiction**: `warm_sandbox()` is a live entry point that's designed to pop from a warm pool for low-latency startup. But nothing ever calls `maintain_warm_pool()` to **fill** that pool. So `warm_sandbox()` always takes the fallback path (`create_sandbox()`) — the pool check at line 702 never finds anything.

The result: 52 lines of dead code (`maintain_warm_pool` + `cleanup_stale_pools`) maintaining state (`_warm_pools`) that is always empty. The warm-pool optimization is aspirational but never activated.

---

## 2. Code Structure Overview

### 2.1 `_warm_pools` Dictionary — `manager.py:120`

```python
self._warm_pools: dict[str, list[SandboxHandle]] = {}
```

Keyed by `"{repo_owner}/{repo_name}"` (via `_get_repo_key()` at line 122). Only three code paths touch this dict:

| Code path | Action | When does it fire? |
|-----------|--------|--------------------|
| `warm_sandbox()` line 702-703 | **Pops** from pool if non-empty | Always (but pool is always empty) |
| `maintain_warm_pool()` line 940-948 | **Fills** the pool | **Never called** |
| `cleanup_stale_pools()` line 965-972 | **Drains** stale entries | **Never called** |

### 2.2 `maintain_warm_pool()` — `manager.py:924-948`

```python
async def maintain_warm_pool(
    self,
    repo_owner: str,
    repo_name: str,
    pool_size: int = 2,
) -> None:
    repo_key = self._get_repo_key(repo_owner, repo_name)
    if repo_key not in self._warm_pools:
        self._warm_pools[repo_key] = []
    current_size = len(self._warm_pools[repo_key])
    for _ in range(pool_size - current_size):
        handle = await self.warm_sandbox(repo_owner, repo_name)
        self._warm_pools[repo_key].append(handle)
```

**What it does**: Ensures `pool_size` warm sandboxes exist for a given repo by calling `warm_sandbox()` for each missing slot.

**Why it's dead**: No caller. It's designed to be called periodically (e.g., from a cron-like mechanism or before a high-traffic event), but no such caller was implemented.

### 2.3 `cleanup_stale_pools()` — `manager.py:950-972`

```python
async def cleanup_stale_pools(
    self,
    max_age_seconds: float = 1800,  # 30 minutes
) -> None:
    now = time.time()
    for repo_key, pool in self._warm_pools.items():
        fresh_sandboxes = []
        for handle in pool:
            if now - handle.created_at > max_age_seconds:
                await handle.terminate()
            else:
                fresh_sandboxes.append(handle)
        self._warm_pools[repo_key] = fresh_sandboxes
```

**What it does**: Iterates all pools, terminates handles older than `max_age_seconds`, keeps the rest.

**Why it's dead**: No caller. Even if `maintain_warm_pool()` were called, `cleanup_stale_pools()` would never run, so stale warm sandboxes would accumulate indefinitely.

### 2.4 `warm_sandbox()` — `manager.py:679-712`

```python
async def warm_sandbox(self, repo_owner, repo_name, control_plane_url=""):
    repo_key = self._get_repo_key(repo_owner, repo_name)
    if self._warm_pools.get(repo_key):
        return self._warm_pools[repo_key].pop(0)  # Pool pop — never reaches here
    config = SandboxConfig(...)
    return await self.create_sandbox(config)  # Always takes this path
```

**Live callers** (these work, but the pool shortcut is dead):

| Caller | File | Line | Context |
|--------|------|------|---------|
| `api_warm_sandbox` | `web_api.py` | 244–277 | HTTP endpoint — warm sandbox for a repo |
| `warm_sandbox` (Modal function) | `functions.py` | 124–143 | Modal `@app.function` decorator |

Both callers get a new sandbox every time. The warm pool adds complexity (and a Python dict in memory) but provides zero benefit.

---

## 3. Options for Resolution

Three mutually exclusive options. Choose exactly one.

---

### Option A: Remove the Dead Code Entirely (Recommended)

**Philosophy**: The warm pool is aspirational infrastructure that has never been activated. Remove it cleanly. If warm-pool optimization is needed later, it can be reimplemented with a proper design that accounts for Modal's cost model and sandbox lifecycle.

**Changes**:

| File | Lines | Change |
|------|-------|--------|
| `manager.py` | 120 | **Remove** `self._warm_pools` initialization |
| `manager.py` | 924–948 | **Remove** `maintain_warm_pool()` method |
| `manager.py` | 950–972 | **Remove** `cleanup_stale_pools()` method |
| `manager.py` | 699, 702–703 | **Simplify** `warm_sandbox()` — remove the pool-check logic, always call `create_sandbox()` directly |
| `manager.py` | 122–124 | **Remove** `_get_repo_key()` (only used by warm pool) |
| `manager.py` | 115–117 | **Update** class docstring — remove warm pool mention |
| `web_api.py` | 244–304 | **Keep** `api_warm_sandbox` endpoint — it still works by calling `warm_sandbox()` → `create_sandbox()` |
| `functions.py` | 124–143 | **Keep** `warm_sandbox` Modal function — same path |

**Result after Option A**:
- `_warm_pools` dict, `maintain_warm_pool()`, `cleanup_stale_pools()`, `_get_repo_key()` → all deleted (~30 lines removed)
- `warm_sandbox()` simplifies to: check if pool exists → removed; just calls `create_sandbox()` (~8 lines simplified to 3)
- `api_warm_sandbox` HTTP endpoint and `functions.py:warm_sandbox` continue working unchanged
- No behavioral change for any caller — `warm_sandbox()` already always fell through to `create_sandbox()`

**Diff sketch for `warm_sandbox()`**:

```diff
     async def warm_sandbox(
         self,
         repo_owner: str,
         repo_name: str,
         control_plane_url: str = "",
     ) -> SandboxHandle:
-        repo_key = self._get_repo_key(repo_owner, repo_name)
-
-        # Check if we have a warm sandbox in the pool
-        if self._warm_pools.get(repo_key):
-            return self._warm_pools[repo_key].pop(0)
-
-        # Create a new warming sandbox
         config = SandboxConfig(
             repo_owner=repo_owner,
             repo_name=repo_name,
             control_plane_url=control_plane_url,
         )
         return await self.create_sandbox(config)
```

---

### Option B: Finish the Implementation (Wire It Up)

**Philosophy**: The warm pool was designed for a reason — reduce perceived latency for high-traffic repos. Finish it properly.

**What it would take beyond the existing code**:

1. **`maintain_warm_pool()` needs a scheduler** — A background task that periodically checks pool size per repo and fills missing slots. Options:
   - A Modal `@app.function(schedule=...)` cron that calls `maintain_warm_pool()` for known high-traffic repos
   - A control-plane-side alarm that fires to the DO, which calls the Modal HTTP endpoint
   - A startup task that pre-warms pools for the most-used repos

2. **`cleanup_stale_pools()` needs a scheduler** — Runs on a timer (e.g., every 15 min) to prevent stale sandboxes from accumulating. Must use `max_age_seconds` that matches the expected session duration.

3. **`_warm_pools` needs cross-instance state** — The current implementation is in-memory on a single Modal container. If `SandboxManager` is instantiated across multiple Modal warm containers, each has its own separate pool. This needs:
   - A shared store (Modal Dict, or external Redis) for pool state across instances
   - Or: dedicate one Modal container as the pool manager

4. **`control_plane_url` gap** — `maintain_warm_pool()` calls `warm_sandbox()` without passing `control_plane_url`. The `warm_sandbox()` call at line 947 doesn't pass it, so the sandbox is created with an empty control plane URL. This means **pre-warmed sandboxes can't talk to the control plane** — they'd need a way to get the URL at assignment time, not at creation time.

**Cost consideration**: Each warm sandbox is a billed Modal container. Keeping 2 warm sandboxes per popular repo costs money 24/7 with no guarantee they'll be used. Modal idle timeout may kill them before assignment anyway.

**Result after Option B**:
- ~120 additional lines added (scheduler, cross-instance state, URL injection)
- $X/month additional Modal compute cost for warm containers
- Real latency improvement only if pool hit rate > 80%

---

### Option C: Leave as Dead Code (Document and Move On)

**Philosophy**: The warm pool skeleton costs nothing (52 lines, a small dict). Keep it as a design artifact for when warm pools are properly scoped.

**Changes**:

| File | Change |
|------|--------|
| `gaps-and-issues.md` | Update status to "Deferred — skeleton kept for future design" |
| *(No code changes)* | |

**Drawbacks**:
- Dead code adds cognitive load — every reader wonders "why is this never called?"
- `_warm_pools` is allocated on every `SandboxManager.__init__()` but never used — minor but unnecessary
- The pool-pop in `warm_sandbox()` creates a false expectation of optimization

---

## 4. Recommendation: Option A (Remove Dead Code)

**Rationale**:

1. **No behavioral impact** — `warm_sandbox()` already always falls through to `create_sandbox()`. Removing the pool code changes nothing for any caller.
2. **Warm pools on Modal have fundamental design problems** — they live in a single container's memory (not shared), they cost money when idle, and the `control_plane_url` can't be known at pre-warm time. These aren't fixable with minor changes.
3. **The HTTP endpoint `api_warm_sandbox` still works** — it just creates a fresh sandbox. The naming ("warm") is slightly misleading, but renaming it would be a separate API change.
4. **30 lines removed, no tests broken** — cleanup with zero risk.

---

## 5. File Inventory for This Change

| File | Lines | Change (Option A) |
|------|-------|-------------------|
| `packages/modal-infra/src/sandbox/manager.py` | 115–124, 679–712, 924–972 | Remove `_warm_pools`, `_get_repo_key`, `maintain_warm_pool`, `cleanup_stale_pools`; simplify `warm_sandbox` |
| `packages/modal-infra/src/sandbox/manager.py` | 115–117 (docstring) | Remove "Maintain warm pools" responsibility |
| `docs/gaps-and-issues/gaps-and-issues.md` | 835–843 | Mark as resolved or move to deferred |
| *(No changes to `web_api.py` or `functions.py`)* | — | Both continue working |

---

## 6. Verification Checklist

- [ ] `warm_sandbox()` in `manager.py` no longer references `_warm_pools` or `_get_repo_key`
- [ ] `maintain_warm_pool()` and `cleanup_stale_pools()` completely removed
- [ ] `_warm_pools` class variable and `__init__` assignment removed
- [ ] `api_warm_sandbox` HTTP endpoint still returns `200` with a valid `SandboxHandle`
- [ ] `functions.py:warm_sandbox` Modal function still works
- [ ] `manager.py` class docstring no longer mentions warm pools
- [ ] All existing tests pass
- [ ] `gaps-and-issues.md` entry updated
