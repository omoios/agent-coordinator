import type { SandboxHandle } from "./provider";

/**
 * SandboxFiles — on-the-fly file delivery into a RUNNING sandbox.
 *
 * The swappable seam behind dynamic secret injection (and any other "drop a
 * file into the box while it runs" need). It is intentionally NOT folded into
 * {@link SandboxProvider}: not every provider can serve files, and the injector
 * should depend only on this narrow capability — so a caller can switch the
 * delivery backend in and out independently of the lifecycle provider.
 *
 * Adapters:
 *   - LocalProcessProvider — writes under the sandbox's temp working dir (today).
 *   - (later) a Modal adapter — the same contract via the `file_put` bridge
 *     command. The interface does not change; only the adapter does.
 *
 * Path contract: `path` is sandbox-relative. Absolute paths and any `..`
 * segment are rejected (no escaping the sandbox root).
 */
export interface SandboxFiles {
  /** Create or overwrite a file at a sandbox-relative path. */
  putFile(handle: SandboxHandle, path: string, content: string): Promise<void>;

  /** Read a file's contents; resolves `null` when the file does not exist. */
  getFile(handle: SandboxHandle, path: string): Promise<string | null>;
}
