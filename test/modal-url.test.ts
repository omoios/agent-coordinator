import { describe, it, expect } from "vitest";
import { modalEndpointUrl } from "../src/lib/modal";

describe("modalEndpointUrl", () => {
  const base = "https://kivo360--open-inspect";

  it("converts underscores in function name to dashes in subdomain", () => {
    expect(modalEndpointUrl(base, "api_create_sandbox")).toBe(
      "https://kivo360--open-inspect-api-create-sandbox.modal.run",
    );
  });

  it("derives every endpoint Modal exposes", () => {
    expect(modalEndpointUrl(base, "api_stop_sandbox")).toBe(
      "https://kivo360--open-inspect-api-stop-sandbox.modal.run",
    );
    expect(modalEndpointUrl(base, "api_build_repo_image")).toBe(
      "https://kivo360--open-inspect-api-build-repo-image.modal.run",
    );
    expect(modalEndpointUrl(base, "api_delete_image")).toBe(
      "https://kivo360--open-inspect-api-delete-image.modal.run",
    );
    expect(modalEndpointUrl(base, "api_health")).toBe(
      "https://kivo360--open-inspect-api-health.modal.run",
    );
  });
});
