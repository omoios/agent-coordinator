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
    expect(modalEndpointUrl(base, "api_sandbox_lifecycle")).toBe(
      "https://kivo360--open-inspect-api-sandbox-lifecycle.modal.run",
    );
    expect(modalEndpointUrl(base, "api_validate_environment")).toBe(
      "https://kivo360--open-inspect-api-validate-environment.modal.run",
    );
    expect(modalEndpointUrl(base, "api_snapshot_sandbox")).toBe(
      "https://kivo360--open-inspect-api-snapshot-sandbox.modal.run",
    );
    expect(modalEndpointUrl(base, "api_health")).toBe(
      "https://kivo360--open-inspect-api-health.modal.run",
    );
  });

  it("routes a localhost base by path (local mock-Modal override)", () => {
    expect(modalEndpointUrl("http://localhost:8790", "api_create_sandbox")).toBe(
      "http://localhost:8790/api-create-sandbox",
    );
    expect(modalEndpointUrl("http://127.0.0.1:8790/", "api_health")).toBe(
      "http://127.0.0.1:8790/api-health",
    );
  });
});
