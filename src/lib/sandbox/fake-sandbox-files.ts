/**
 * FakeSandboxFiles — an in-memory SandboxFiles adapter for testing.
 *
 * Uses a Map keyed by `${sandboxId}::${path}`. Path safety is the shared
 * {@link assertSandboxRelativePath} guard (absolute paths and `..` rejected).
 */
import type { SandboxFiles } from "./sandbox-files";
import { assertSandboxRelativePath } from "./sandbox-files";
import type { SandboxHandle } from "./provider";

export class FakeSandboxFiles implements SandboxFiles {
  readonly name = "fake";

  readonly #store = new Map<string, string>();

  async putFile(handle: SandboxHandle, path: string, content: string): Promise<void> {
    assertSandboxRelativePath(path);
    this.#store.set(`${handle.sandboxId}::${path}`, content);
  }

  async getFile(handle: SandboxHandle, path: string): Promise<string | null> {
    assertSandboxRelativePath(path);
    return this.#store.get(`${handle.sandboxId}::${path}`) ?? null;
  }
}
