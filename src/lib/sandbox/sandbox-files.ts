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
 *   - LocalProcessProvider — writes under the sandbox's temp working dir (local).
 *   - BridgeSandboxFiles — the cloud adapter: same contract via the `file_put` /
 *     `file_get` bridge commands over the sandbox WS. The interface does not
 *     change; only the adapter (and its transport) does.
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

/**
 * Reject anything that is not a safe sandbox-relative path: absolute paths
 * (POSIX `/`, Windows drive `C:\`, or UNC `\\`) and any `..` traversal segment.
 * The single canonical guard every {@link SandboxFiles} adapter shares so the
 * "no escaping the sandbox root" contract can never drift between adapters.
 * Implemented without `node:path` so it is safe in the Workers runtime.
 */
export function assertSandboxRelativePath(path: string): void {
  const isAbsolute =
    path.startsWith("/") || path.startsWith("\\") || /^[a-zA-Z]:[\\/]/.test(path);
  if (isAbsolute || path.split(/[\\/]/).includes("..")) {
    throw new Error(`Unsafe sandbox path: ${JSON.stringify(path)}`);
  }
}
