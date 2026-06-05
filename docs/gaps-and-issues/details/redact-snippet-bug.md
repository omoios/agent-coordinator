# 2026 redact-snippet-bug — Fix Details

> **Parent gap doc**: [`../gaps-and-issues.md#2026-redact-snippet-bug--anthropic-api-keys-partially-leak-through-redaction-regex`](../gaps-and-issues.md#2026-redact-snippet-bug--anthropic-api-keys-partially-leak-through-redaction-regex)
> **Priority**: 🟡 MEDIUM (security)
> **Status**: Unfixed
> **Estimated effort**: 30 min (regex change + test additions)

## Problem

The `redactSnippet()` function in `src/lib/redact-snippet.ts` uses regex patterns that
fail to fully redact real-world API keys. The regex `sk-[a-zA-Z0-9]+` stops matching
at the first `-` character, so keys containing internal dashes — notably Anthropic's
`sk-ant-api03-...` format — are only partially redacted. The prefix `sk-ant` is masked
but `-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` leaks through.

Beyond the Anthropic case, several well-known key formats are entirely unmatched:
GitHub tokens (`ghp_*`, `ghs_*`, `gho_*`, etc.), AWS access keys (`AKIA*`), and
Better Auth API key prefixes are never caught.

## Scope

This is a **defense-in-depth** redaction layer — the primary protection is that system
env vars override user secrets and that the snippet is the model's own output, which
rarely echoes an injected key (see `src/lib/redact-snippet.ts:1-7`). The function is
called at exactly **one site**:

| Call site | File | Line | Purpose |
|-----------|------|------|---------|
| `snippet` var | `src/do/session-do.ts` | 2625 | Redacts bridge response snippet before returning to caller |

Nevertheless, a partial key leak is a security concern that should be fixed regardless
of the primary protections.

---

## Root Cause

### Current regex (line 10)

```typescript
result = result.replace(/sk-[a-zA-Z0-9]+/g, "sk-***");
```

**Character class `[a-zA-Z0-9]` does not include `-` (hyphen) or `_` (underscore).**

This means:
- `sk-livekey9876` → fully matched, redacted to `sk-***` ✅
- `sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` → only `sk-ant` matches, producing
  `sk-***-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` ❌ — the key body leaks
- `sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` → only `sk-proj` matches ❌

### Character-by-character walkthrough

```
Input:  "Here is sk-ant-api03-abc123def456ghi789"
Match:   sk-ant   (stops at '-' after 'sk-ant')
         ^^^^^^
Result: "Here is sk-***-api03-abc123def456ghi789"
                         ^^^^^^^^^^^^^^^^^^^^^^^^ LEAKED
```

---

## Key Patterns to Cover

Based on the upstream design pack (`docs/design/background-agent-platform/07-storage-memory-policies-skills/subsystems/05-artifact-store/design.md:425-443`)
and real-world key formats, the following patterns need redaction:

| Pattern | Example | Currently caught? | Risk |
|---------|---------|-------------------|------|
| OpenAI (`sk-...`) | `sk-livekey9876` | ✅ Yes (no dashes) | Low |
| OpenAI project keys | `sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Partial (dashes) | Medium |
| Anthropic API keys | `sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Partial (dashes) | **High** — Anthropic keys always have dashes |
| GitHub PAT (classic) | `ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Not matched | **High** — common leak |
| GitHub OAuth access | `gho_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Not matched | Medium |
| GitHub user-to-server | `ghu_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Not matched | Low |
| GitHub installation | `ghs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Not matched | Medium — used in clone/push |
| GitHub refresh | `ghr_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx` | ❌ Not matched | Low |
| AWS access key | `AKIAxxxxxxxxxxxx` | ❌ Not matched | Low (rare outside env config) |
| Better Auth API key | `prefix_xxxxx` | ❌ Not matched | **High** — platform keys |
| Generic `key-...` | `key-abc123def456` | ✅ Yes | Low |
| Bearer tokens | `Bearer eyJ...` | ✅ Yes | Low |
| Named secrets (api_key:, token:, secret:, password:, credential:) | `api_key: glmabc123` | ✅ Yes (line 17-20) | Low |
| SSH private keys | `-----BEGIN RSA PRIVATE KEY-----...` | ❌ Not matched | Low (multi-line, rare in snippets) |
| JWT tokens | `eyJxxx.eyJxxx.xxx` | ❌ Not matched | Medium |

---

## Exact Fix Required

### File: `src/lib/redact-snippet.ts`

**3 changes:**

#### Change 1 — Broaden `sk-` regex (line 10)

Add underscore and hyphen to the character class so multi-segment keys are matched:

```typescript
// BEFORE (line 10):
result = result.replace(/sk-[a-zA-Z0-9]+/g, "sk-***");

// AFTER:
result = result.replace(/sk-[a-zA-Z0-9_-]+/g, "sk-***");
```

The `-` is placed at the **end** of the character class (`[a-zA-Z0-9_-]`) so it is
treated as a literal hyphen, not a range operator. The `_` is added to catch any
future key format using underscores.

#### Change 2 — Add GitHub token patterns (insert after line 12, before the `key:`/`Bearer` regex block)

```typescript
// GitHub tokens: ghp_ (PAT), gho_ (OAuth), ghu_ (user-to-server),
// ghs_ (installation), ghr_ (refresh)
result = result.replace(/gh[psou]_[a-zA-Z0-9_]+/g, "gh$1_***");
```

Or simpler — match any `gh[psou]_` prefix with a sufficiently long alphanumeric body:

```typescript
result = result.replace(/gh[psou]_[a-zA-Z0-9]+/g, "gh$1_***");
```

#### Change 3 — Add AWS access key pattern (insert after GitHub pattern)

```typescript
// AWS access keys
result = result.replace(/AKIA[A-Z0-9]{16}/g, "AKIA***");
```

#### Full "after" state of the function (lines 8-22):

```typescript
export function redactSnippet(text: string, maxLength: number): string {
  let result = text.slice(0, maxLength);
  result = result.replace(/sk-[a-zA-Z0-9_-]+/g, "sk-***");           // line 10 — FIXED
  result = result.replace(/key-[a-zA-Z0-9]+/g, "key-***");           // line 11 — unchanged
  result = result.replace(/Bearer\s+\S+/gi, "Bearer ***");           // line 12 — unchanged
  result = result.replace(/gh[psou]_[a-zA-Z0-9]+/g, "gh$1_***");    // line 13 — NEW: GitHub tokens
  result = result.replace(/AKIA[A-Z0-9]{16}/g, "AKIA***");           // line 14 — NEW: AWS access keys
  // Capture the `key:`/`key=` prefix (group 1) and DROP the value...  // line 16 — unchanged
  result = result.replace(
    /(["']?(?:api[_-]?key|token|secret|password|credential)["']?\s*[:=]\s*["']?)[^\s"'{},]+/gi,
    "$1***REDACTED***",
  );
  return result;
}
```

### Considerations for the replacement string

| Regex | Replacement | Notes |
|-------|-------------|-------|
| `sk-[a-zA-Z0-9_-]+` | `"sk-***"` | The `$&` bug was already fixed; this uses a static replacement like the existing pattern. Using `$1` would require capturing `sk-` as group 1. The static `"sk-***"` is consistent with the existing `sk-` and `key-` rules. |
| `gh[psou]_[a-zA-Z0-9]+` | `"gh$1_***"` or `"ghp_***"` | If using `gh[psou]_`, the replacement `"ghp_***"` would lose the prefix distinction for non-PAT tokens. Using `"gh$1_***"` preserves the type (OAuth vs PAT vs installation). **But** `$1` would be the character matched by `[psou]`, producing e.g. `ghp_***`. This works correctly since `$1` is the single-character group. **Alternative**: use a static `"gh*_***"` — simpler but loses the prefix letter. **Recommended**: `"ghp_***"` as a blanket match since all GitHub token types look similar and the exact type doesn't matter for redaction. |

### What is NOT being fixed in this change

- **JWT tokens** (`eyJ...`): JWTs are typically bearer tokens already caught by the
  `Bearer\s+\S+` rule. Standalone JWT values in plain text are excluded — they're rare
  in model output and would require a length heuristic to avoid false positives.
- **SSH private keys**: Multi-line; unlikely to appear in a 200-char snippet.
- **Better Auth API key prefixes**: Better Auth keys use arbitrary user-set prefixes
  (`prefix_xxxxx`), which cannot be pattern-matched generically. Already partially
  covered by the generic `key:` / `api_key:` / `token:` rules (lines 17-20).
- **LiteLLM virtual keys**: Format `sk-litellm-...` is already caught by the broadened
  `sk-[a-zA-Z0-9_-]+` regex.
- **OpenAI org keys**: Format `org-xxxxxxxxxxxxxxxxxxxxxxxx` — no common prefix to match.

---

## Test Plan

### File: `test/redact-snippet.test.ts` — New test cases

#### Insert block after line 28 ("still masks sk-, key-, and Bearer tokens" test)

**Test A — Anthropic-style keys with internal dashes:**
```typescript
it("fully redacts Anthropic-style sk-ant keys with internal dashes", () => {
  const input = "key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456";
  const out = redactSnippet(input, 200);
  expect(out).not.toContain("abcdefghijklmnopqrstuvwxyz123456");
  expect(out).toContain("sk-***");
  // The entire key body must be gone, not just the first segment
  expect(out).not.toMatch(/sk-ant-api03/);
});
```

**Test B — OpenAI project-style keys:**
```typescript
it("fully redacts sk-proj keys with internal dashes", () => {
  const input = "sk-proj-aaaaaaaaaaaabbbbbbbbbbccccccccccdddddddddd";
  const out = redactSnippet(input, 200);
  expect(out).not.toMatch(/sk-proj-[a-zA-Z0-9]/);
  expect(out).toContain("sk-***");
});
```

**Test C — LiteLLM virtual keys:**
```typescript
it("redacts LiteLLM sk-litellm keys", () => {
  const input = "using secret sk-litellm-abc123def456";
  const out = redactSnippet(input, 200);
  expect(out).not.toContain("abc123def456");
  expect(out).toContain("sk-***");
});
```

**Test D — GitHub personal access tokens:**
```typescript
it("redacts GitHub ghp_ tokens", () => {
  const input = "token: ghp_abcdefghijklmnopqrstuvwxyz0123456789abcd";
  const out = redactSnippet(input, 200);
  expect(out).not.toContain("ghp_abcdefghijklmnopqrstuvwxyz0123456789abcd");
  expect(out).toContain("ghp_***");
});
```

**Test E — GitHub installation tokens:**
```typescript
it("redacts GitHub ghs_ installation tokens", () => {
  const input = "ghs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  const out = redactSnippet(input, 200);
  expect(out).not.toContain("ghs_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");
  expect(out).toContain("ghp_***");
});
```

**Test F — AWS access keys:**
```typescript
it("redacts AWS AKIA access keys", () => {
  const input = "AKIAIOSFODNN7EXAMPLE";
  const out = redactSnippet(input, 200);
  expect(out).not.toContain("AKIAIOSFODNN7EXAMPLE");
  expect(out).toContain("AKIA***");
});
```

**Test G — Regression: existing `sk-` keys without dashes still redact:**
```typescript
it("still masks simple sk- keys without dashes (regression)", () => {
  expect(redactSnippet("here is sk-livekey9876 ok", 200)).toBe("here is sk-*** ok");
});
```

**Test H — Regression: `Bearer` tokens still redact:**
```typescript
it("still masks Bearer tokens (regression)", () => {
  const input = "Authorization: Bearer tok_aaa.bbb";
  const out = redactSnippet(input, 200);
  expect(out).toContain("Bearer ***");
  expect(out).not.toContain("tok_aaa.bbb");
});
```

**Test I — Existing generic `api_key:` / `token:` / `secret:` rules still work:**
(No new test needed — existing `it.each` block at lines 18-28 covers this.)

**Test J — False-positive guard: ordinary text with sk- prefix is not incorrectly handled:**
```typescript
it("leaves benign text with sk- prefix untouched", () => {
  // "sk-" followed by a short or ambiguous pattern shouldn't break
  const benign = "The skill-set for this task is broad.";
  expect(redactSnippet(benign, 200)).toBe(benign);
});
```

### Test execution

```bash
# Run existing tests first to confirm baseline passes
npx vitest run test/redact-snippet.test.ts

# Run with verbose output to see new test results
npx vitest run test/redact-snippet.test.ts --reporter=verbose

# Run full test suite to check for regressions
npm test
```

### Expected test results

| Test | Status | Notes |
|------|--------|-------|
| Existing tests (lines 12-44) | ✅ Still pass | No existing behavior changed |
| Test A — Anthropic `sk-ant-api03-...` | ✅ Full redaction | Core fix validation |
| Test B — OpenAI `sk-proj-...` | ✅ Full redaction | Same fix applies |
| Test C — LiteLLM `sk-litellm-...` | ✅ Full redaction | Caught by same broadened regex |
| Test D — GitHub `ghp_...` | ✅ Redacted | New pattern |
| Test E — GitHub `ghs_...` | ✅ Redacted | New pattern |
| Test F — AWS `AKIA...` | ✅ Redacted | New pattern |
| Test G — Simple `sk-...` regression | ✅ Unchanged | Regex still matches simple format |
| Test H — Bearer regression | ✅ Unchanged | No change to Bearer rule |
| Test I — Generic key: rules | ✅ Unchanged | No change to line 17-20 |
| Test J — False-positive guard | ✅ Benign untouched | No false matches on "skill-set" |

---

## Files Changed

| File | Change Type | Lines |
|------|-------------|-------|
| `src/lib/redact-snippet.ts` | Modify | Line 10 (`sk-` regex), lines 13-14 (new GitHub + AWS patterns) |
| `test/redact-snippet.test.ts` | Add | ~45 lines of new test cases (insert after line 28) |

Total: **2 files changed**, ~12 lines of production code, ~45 lines of tests.

---

## Cross-References

- Design pack artifact store redaction patterns:
  `docs/design/background-agent-platform/07-storage-memory-policies-skills/subsystems/05-artifact-store/design.md:425-443`
  — defines similar patterns (`sk-[A-Za-z0-9]{20,}`, `sk-ant-[A-Za-z0-9]{20,}`,
  `ghp_[A-Za-z0-9]{36}`, `ghs_[A-Za-z0-9]{36}`, `AKIA[A-Z0-9]{16}`) that should be
  kept in sync with the snippet redactor.
- Parent gap: `docs/gaps-and-issues/gaps-and-issues.md:650-663`
- Security review note: `docs/design/agent-architecture-review/_agent-notes/4-security.md:43`
- Current state doc: `docs/design/background-agent-platform/CURRENT-STATE-secrets-scopes-environments.md:30`
- Caller: `src/do/session-do.ts:2625` — `redactSnippet(bridgeResult.response_snippet ?? "", 200)`
- Test file: `test/redact-snippet.test.ts` (45 lines, 5 test blocks)
