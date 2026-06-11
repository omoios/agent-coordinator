/**
 * injectSecretsIntoSandbox — resolve user secrets via the {@link SecretsManager}
 * port (P1) and deliver them into a RUNNING sandbox via the {@link SandboxFiles}
 * seam (P2), as a dotenv file the sandbox's shell/tools can source.
 *
 * This is the on-the-fly path: it can run any time after the sandbox is up, as
 * often as needed (re-running overwrites the env file with the latest values).
 * Both dependencies are swappable interfaces — Fake/Pg secrets store, local /
 * (later) Modal file delivery — so the same orchestration works locally today
 * and against Modal later with zero changes here.
 */

import type { SecretsManager } from "./secrets-manager";
import type { SandboxFiles } from "../sandbox/sandbox-files";
import type { SandboxHandle } from "../sandbox/provider";

export interface InjectSecretsInput {
  /** Where secret values are resolved from (P1 port). */
  secrets: SecretsManager;
  /** How the rendered env file is delivered into the sandbox (P2 seam). */
  files: SandboxFiles;
  /** The target running sandbox. */
  handle: SandboxHandle;
  /** Tenant the secrets belong to. */
  tenantId: string;
  /** Secret keys to resolve and inject. */
  keys: readonly string[];
  /** Sandbox-relative path of the env file to write. Defaults to ".env". */
  path?: string;
}

export interface InjectSecretsResult {
  /** The sandbox-relative path the env file was written to. */
  path: string;
  /** Keys that resolved to a value and were written. */
  injected: string[];
  /** Requested keys that had no value for the tenant (skipped, not an error). */
  missing: string[];
}

/**
 * Render one dotenv line. Values are double-quoted with `\`, `"` and newlines
 * escaped — the standard dotenv quoted form, which round-trips through dotenv
 * parsers (and is safe for values containing spaces or `#`).
 */
function renderDotenvLine(key: string, value: string): string {
  const escaped = value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n");
  return `${key}="${escaped}"`;
}

export async function injectSecretsIntoSandbox(
  input: InjectSecretsInput,
): Promise<InjectSecretsResult> {
  const path = input.path ?? ".env";
  const injected: string[] = [];
  const missing: string[] = [];
  const lines: string[] = [];

  for (const key of input.keys) {
    const value = await input.secrets.get({ tenantId: input.tenantId, key });
    if (value === null) {
      missing.push(key);
      continue;
    }
    lines.push(renderDotenvLine(key, value));
    injected.push(key);
  }

  // A trailing newline keeps the file POSIX-clean; an empty set writes an empty
  // file (deterministic — the landing spot always exists after a call).
  const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  await input.files.putFile(input.handle, path, content);

  return { path, injected, missing };
}

export interface InjectResolvedSecretsInput {
  /** How the rendered env file is delivered into the sandbox (P2 seam). */
  files: SandboxFiles;
  /** The target running sandbox. */
  handle: SandboxHandle;
  /**
   * Secret values the CALLER has already resolved — and already authorized.
   * Use this when the gate + resolution live in the domain ABOVE the
   * SecretsManager port (e.g. the DO's capability-gated
   * resolveEffectiveTenantSecrets), so injection never re-resolves through a
   * raw, ungated store.
   */
  secrets: Readonly<Record<string, string>>;
  /** Sandbox-relative path of the env file to write. Defaults to ".env". */
  path?: string;
}

/**
 * Deliver an ALREADY-resolved secret map as a dotenv file. Identical wire format
 * to {@link injectSecretsIntoSandbox} (same renderer), but skips the
 * SecretsManager port because the caller owns resolution + authorization. Every
 * provided key is treated as injected (there is no "missing" — the caller
 * decided the set).
 */
export async function injectResolvedSecretsIntoSandbox(
  input: InjectResolvedSecretsInput,
): Promise<InjectSecretsResult> {
  const path = input.path ?? ".env";
  const keys = Object.keys(input.secrets);
  const lines = keys.map((key) => renderDotenvLine(key, input.secrets[key]));
  const content = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  await input.files.putFile(input.handle, path, content);
  return { path, injected: keys, missing: [] };
}
