/**
 * Regression tests for redactSnippet.
 *
 * Guards against the `$&` bug (BUG-1): the generic `key: value` rule used to
 * re-emit the whole match and merely append a marker, leaking the very value it
 * claimed to mask. These tests assert the secret VALUE never survives the output.
 */
import { describe, it, expect } from "vitest";
import { redactSnippet } from "../src/lib/redact-snippet";

describe("redactSnippet", () => {
  it("masks the value of a generic key:value secret (the BUG-1 regression)", () => {
    const out = redactSnippet("password: hunter2", 200);
    expect(out).not.toContain("hunter2");
    expect(out).toContain("***REDACTED***");
  });

  it.each([
    ["api_key: glmabc123", "glmabc123"],
    ["api-key=deadbeef42", "deadbeef42"],
    ['{"token": "abc123xyz"}', "abc123xyz"],
    ["secret=mysupersecret", "mysupersecret"],
    ["credential : topsecretvalue", "topsecretvalue"],
  ])("does not leak the value in %j", (input, leakedValue) => {
    const out = redactSnippet(input, 200);
    expect(out).not.toContain(leakedValue);
    expect(out).toContain("***REDACTED***");
  });

  it("still masks sk-, key-, and Bearer tokens", () => {
    expect(redactSnippet("here is sk-livekey9876 ok", 200)).toBe("here is sk-*** ok");
    expect(redactSnippet("Authorization: Bearer tok_aaa.bbb", 200)).toContain("Bearer ***");
    expect(redactSnippet("Authorization: Bearer tok_aaa.bbb", 200)).not.toContain("tok_aaa.bbb");
  });

  it("fully redacts Anthropic sk-ant keys with internal dashes (the truncation bug)", () => {
    const input = "key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz123456";
    const out = redactSnippet(input, 200);
    // The whole key body must be gone, not just the first `sk-ant` segment.
    expect(out).not.toContain("abcdefghijklmnopqrstuvwxyz123456");
    expect(out).not.toContain("api03");
    expect(out).not.toMatch(/sk-ant/);
    expect(out).toContain("sk-***");
  });

  it("fully redacts OpenAI sk-proj keys with internal dashes", () => {
    const input = "sk-proj-aaaaaaaaaaaabbbbbbbbbbccccccccccdddddddddd";
    const out = redactSnippet(input, 200);
    expect(out).not.toMatch(/sk-proj-[a-zA-Z0-9]/);
    expect(out).toContain("sk-***");
  });

  it("redacts LiteLLM sk-litellm virtual keys", () => {
    const out = redactSnippet("using secret sk-litellm-abc123def456 now", 200);
    expect(out).not.toContain("abc123def456");
    expect(out).toContain("sk-***");
  });

  it.each([
    ["ghp_ (PAT)", "ghp_abcdefghijklmnopqrstuvwxyz0123456789abcd"],
    ["gho_ (OAuth)", "gho_abcdefghijklmnopqrstuvwxyz0123456789abcd"],
    ["ghu_ (user-to-server)", "ghu_abcdefghijklmnopqrstuvwxyz0123456789abcd"],
    ["ghs_ (installation)", "ghs_abcdefghijklmnopqrstuvwxyz0123456789abcd"],
    ["ghr_ (refresh)", "ghr_abcdefghijklmnopqrstuvwxyz0123456789abcd"],
  ])("fully redacts GitHub %s tokens", (_label, token) => {
    // No `token:`/`secret:` prefix here: the generic key:value rule runs last and
    // would re-mask the value, hiding whether the gh-specific rule fired. A bare
    // token isolates the gh rule and proves the `ghp_***` marker is emitted.
    const out = redactSnippet(`${token} appeared in output`, 200);
    expect(out).not.toContain(token);
    expect(out).toContain("ghp_***");
  });

  it("fully redacts GitHub fine-grained github_pat_ tokens", () => {
    const token = "github_pat_11ABCDEFG0abcdefghij_klmnopqrstuvwxyz0123456789ABCDEFGH";
    const out = redactSnippet(`${token} appeared in output`, 200);
    expect(out).not.toContain(token);
    expect(out).toContain("ghp_***");
  });

  it("redacts AWS AKIA access key IDs", () => {
    const out = redactSnippet("AKIAIOSFODNN7EXAMPLE in config", 200);
    expect(out).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(out).toContain("AKIA***");
  });

  it("leaves benign text untouched (no false positives)", () => {
    // Ordinary prose with no key-shaped substrings must survive verbatim.
    const benign = "The work-stream is broad and the plan is clear.";
    expect(redactSnippet(benign, 200)).toBe(benign);
  });

  it("leaves benign text untouched", () => {
    const benign = "Hello, I am an AI assistant.";
    expect(redactSnippet(benign, 200)).toBe(benign);
  });

  it("truncates to maxLength before redacting", () => {
    expect(redactSnippet("abcdefghij", 4)).toBe("abcd");
    expect(redactSnippet("", 200)).toBe("");
  });
});
