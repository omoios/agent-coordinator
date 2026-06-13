import { describe, it, expect } from "vitest";
import { trustedReturnUrl } from "../src/routes/github";

const ALLOWED = "http://localhost:5174,https://agents.omoios.dev,https://app.omoios.dev";

describe("trustedReturnUrl (post-install open-redirect guard)", () => {
  it("returns null when no state is provided", () => {
    expect(trustedReturnUrl(undefined, ALLOWED)).toBeNull();
    expect(trustedReturnUrl("", ALLOWED)).toBeNull();
  });

  it("returns null for a non-URL state", () => {
    expect(trustedReturnUrl("not a url", ALLOWED)).toBeNull();
  });

  it("rejects a trusted origin over non-https (downgrade)", () => {
    // localhost is allowed as http, but a prod https origin must stay https.
    expect(trustedReturnUrl("http://app.omoios.dev/x", ALLOWED)).toBeNull();
  });

  it("rejects an untrusted origin even over https (open-redirect block)", () => {
    expect(trustedReturnUrl("https://evil.example.com/phish", ALLOWED)).toBeNull();
  });

  it("honors a trusted https origin and preserves the path", () => {
    expect(trustedReturnUrl("https://app.omoios.dev/onboarding/github", ALLOWED)).toBe(
      "https://app.omoios.dev/onboarding/github",
    );
  });

  it("returns null when the allowlist is empty", () => {
    expect(trustedReturnUrl("https://app.omoios.dev/x", "")).toBeNull();
    expect(trustedReturnUrl("https://app.omoios.dev/x", undefined)).toBeNull();
  });
});
