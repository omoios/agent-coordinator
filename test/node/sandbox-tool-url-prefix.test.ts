import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Sandbox tool URL-prefix conformance (WS2a, 2026-06-12).
 *
 * Sandbox-side tools call the control plane over HTTP. The Hono sessions router
 * mounts at `/api/sessions/:id/...`, but the tool clients historically built bare
 * `/sessions/:id/...` URLs → every such call 404'd. WS2a fixed the four URL
 * builders; this guard keeps them fixed: every `/sessions/${...}` template in a
 * tool client must be an `/api/sessions/${...}` template.
 *
 * (The 3 task tools — spawn/get/cancel — import bridgeFetch from _bridge-client.js
 * and pass bare paths like "/children", so the prefix lives only in the builders
 * checked here.)
 */
const ROOT = resolve(__dirname, "..", "..");
const TD = "packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime";

// Every file that constructs a control-plane session URL itself.
const URL_BUILDERS = [
  `${TD}/tools/_bridge-client.js`,
  `${TD}/bin/upload-media.js`,
  `${TD}/plugins/inspect-plugin.js`,
  `${TD}/plugins/codex-auth-plugin.js`,
];

const SESSIONS_TMPL = /\/sessions\/\$\{/g; // matches inside /api/sessions/${ too
const API_SESSIONS_TMPL = /\/api\/sessions\/\$\{/g;

describe("sandbox tool clients target /api/sessions/", () => {
  for (const file of URL_BUILDERS) {
    it(`${file.split("/").pop()} builds only /api/sessions/ URLs`, () => {
      const src = readFileSync(resolve(ROOT, file), "utf8");
      const bare = (src.match(SESSIONS_TMPL) ?? []).length;
      const api = (src.match(API_SESSIONS_TMPL) ?? []).length;
      // every `/sessions/${` occurrence must be the tail of an `/api/sessions/${`
      expect(api, `${file} constructs no session URL — did the builder move?`).toBeGreaterThan(0);
      expect(
        bare,
        `${file} has a bare /sessions/\${...} URL missing the /api prefix (would 404)`,
      ).toBe(api);
    });
  }
});
