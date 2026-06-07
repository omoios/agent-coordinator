/**
 * FakeSandboxFiles — an in-memory SandboxFiles adapter for testing.
 *
 * Uses a Map keyed by `${sandboxId}::${path}`. Path safety mirrors
 * LocalProcessProvider.#resolveInWorkdir: absolute paths and any `..`
 * segment are rejected.
 */
import { isAbsolute } from "node:path";
import type { SandboxFiles } from "./sandbox-files";
import type { SandboxHandle } from "./provider";

/** Reject absolute paths and path-traversal segments, matching
 * LocalProcessProvider.#resolveInWorkdir. */
function assertSafePath(path: string): void {
  if (isAbsolute(path) || path.split(/[\\/]/).includes("..")) {
    throw new Error(`Unsafe sandbox path: ${JSON.stringify(path)}`);
  }
}

export class FakeSandboxFiles implements SandboxFiles {
  readonly name = "fake";

  readonly #store = new Map<string, string>();

  async putFile(handle: SandboxHandle, path: string, content: string): Promise<void> {
    assertSafePath(path);
    this.#store.set(`${handle.sandboxId}::${path}`, content);
  }

  async getFile(handle: SandboxHandle, path: string): Promise<string | null> {
    assertSafePath(path);
    return this.#store.get(`${handle.sandboxId}::${path}`) ?? null;
  }
}
