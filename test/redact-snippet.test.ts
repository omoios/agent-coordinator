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

  it("leaves benign text untouched", () => {
    const benign = "Hello, I am an AI assistant.";
    expect(redactSnippet(benign, 200)).toBe(benign);
  });

  it("truncates to maxLength before redacting", () => {
    expect(redactSnippet("abcdefghij", 4)).toBe("abcd");
    expect(redactSnippet("", 200)).toBe("");
  });
});
