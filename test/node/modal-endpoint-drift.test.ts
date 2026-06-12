import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Modal endpoint-drift guard (WS8, 2026-06-12).
 *
 * The control plane (TS) calls Modal web endpoints by NAME over HTTP. There is no
 * compiler link between a CP caller and the Python `@fastapi_endpoint` it targets,
 * so a rename/removal on one side silently 404s on the other — exactly the
 * `api_delete_image` vs `api_delete_provider_image` bug. This test ties the two
 * sides together:
 *   • the REGISTERED set = the `api_*` endpoints actually defined in web_api.py,
 *   • the EXPECTED set is pinned here (add/remove an endpoint without updating → red),
 *   • every endpoint a CP caller references must be REGISTERED,
 *   • removed endpoints must not resurface anywhere in src/.
 */
const ROOT = resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

// Endpoints the control plane is allowed to call (the post-repo-image-kill set).
const EXPECTED = [
  "api_create_sandbox",
  "api_health",
  "api_restore_sandbox",
  "api_sandbox_lifecycle",
  "api_snapshot_sandbox",
  "api_validate_environment",
].sort();

// Removed/consolidated — must never be referenced by CP code again.
const REMOVED = [
  "api_warm_sandbox",
  "api_build_repo_image",
  "api_delete_provider_image",
  "api_delete_image",
];

// CP files that actually issue Modal HTTP calls (by name).
const CP_CALLERS = [
  "src/lib/sandbox/modal-provider.ts",
  "src/routes/environments.ts",
  "src/lib/modal.ts",
];

function registeredEndpoints(): string[] {
  const py = read("packages/modal-infra/src/web_api.py");
  // every web endpoint is `@fastapi_endpoint(...)` immediately above `def api_*`
  const names = new Set<string>();
  const re = /@fastapi_endpoint\([^)]*\)\s*(?:async\s+)?def\s+(api_\w+)/g;
  for (const m of py.matchAll(re)) names.add(m[1]);
  return [...names].sort();
}

function referencedEndpoints(): string[] {
  const names = new Set<string>();
  for (const f of CP_CALLERS) {
    for (const m of read(f).matchAll(/["'](api_[a-z_]+)["']/g)) names.add(m[1]);
  }
  return [...names].sort();
}

describe("Modal endpoint registry — CP callers and web_api.py agree", () => {
  it("web_api.py registers exactly the expected endpoint set", () => {
    expect(
      registeredEndpoints(),
      "web_api.py endpoints drifted from EXPECTED — update both web_api.py and this pin together",
    ).toEqual(EXPECTED);
  });

  it("every endpoint a CP caller references is actually registered", () => {
    const registered = new Set(registeredEndpoints());
    const orphans = referencedEndpoints().filter((n) => !registered.has(n));
    expect(
      orphans,
      `CP references endpoint(s) web_api.py does not register (404 at runtime): ${orphans.join(", ")}`,
    ).toEqual([]);
  });

  it("removed endpoints are not registered and not referenced anywhere in src/", () => {
    const registered = new Set(registeredEndpoints());
    for (const gone of REMOVED) {
      expect(registered.has(gone), `${gone} was removed but is still registered in web_api.py`).toBe(false);
    }
    // tracked-only grep; git grep exits 1 (no match) which we want.
    let hits = "";
    try {
      hits = execFileSync(
        "git",
        [
          "grep", "-nE", REMOVED.map((n) => `["']${n}["']`).join("|"),
          "--", "src/", "test/", ":!test/node/modal-endpoint-drift.test.ts",
        ],
        { cwd: ROOT, encoding: "utf8" },
      );
    } catch (e) {
      if ((e as { status?: number }).status !== 1) throw e;
    }
    expect(hits, `removed Modal endpoint name(s) still referenced:\n${hits}`).toBe("");
  });
});
