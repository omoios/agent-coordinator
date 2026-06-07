/**
 * BridgeSandboxFiles — the CLOUD SandboxFiles adapter.
 *
 * On-the-fly file delivery into a running sandbox that the control plane reaches
 * ONLY over the bridge WebSocket (no shared filesystem, unlike LocalProcessProvider;
 * and Modal's SDK has no app-side file-write API). It rides the conformance-gated
 * `file_put` / `file_get` bridge commands: the control plane sends the command
 * down the sandbox's WS and awaits the `*_ack`, and the in-sandbox runtime writes/
 * reads under `/workspace`.
 *
 * This is a control-plane -> sandbox-HOST operation, NOT an agent operation — it
 * lands whether or not an agent prompt is in flight, exactly what dynamic secret
 * injection needs. It therefore depends on a narrow {@link BridgeFileChannel}
 * (the two file ops + their ack plumbing), NOT on the agent protocol. The DO
 * supplies the real channel (its `sendFilePut`/`sendFileGet` over the sandbox WS);
 * {@link FakeBridgeFileChannel} backs conformance with zero infra.
 *
 * Path safety is enforced HERE (synchronously, before the wire) via the shared
 * {@link assertSandboxRelativePath} guard — defense in depth on top of the
 * in-sandbox `/workspace` jail.
 */
import type { SandboxFiles } from "./sandbox-files";
import { assertSandboxRelativePath } from "./sandbox-files";
import type { SandboxHandle } from "./provider";

/** Outcome of a `file_put` round-trip (mirrors the bridge `file_put_ack`). */
export interface FilePutOutcome {
  success: boolean;
  error?: string;
  bytes?: number;
}

/** Outcome of a `file_get` round-trip (mirrors the bridge `file_get_ack`).
 *  `content` is `null` when the file does not exist (NOT an error). */
export interface FileGetOutcome {
  success: boolean;
  content?: string | null;
  error?: string;
}

/**
 * The control-plane -> sandbox file command channel: send `file_put` / `file_get`
 * over the sandbox WS and resolve when the matching `*_ack` returns. The DO is
 * the real implementation (one sandbox per DO); the fake keys by `handle.sandboxId`.
 */
export interface BridgeFileChannel {
  putFile(
    handle: SandboxHandle,
    path: string,
    content: string,
    encoding?: "utf-8" | "base64",
  ): Promise<FilePutOutcome>;
  getFile(handle: SandboxHandle, path: string): Promise<FileGetOutcome>;
}

export class BridgeSandboxFiles implements SandboxFiles {
  readonly name = "bridge";
  readonly #channel: BridgeFileChannel;

  constructor(channel: BridgeFileChannel) {
    this.#channel = channel;
  }

  async putFile(handle: SandboxHandle, path: string, content: string): Promise<void> {
    assertSandboxRelativePath(path);
    const result = await this.#channel.putFile(handle, path, content);
    if (!result.success) {
      throw new Error(result.error ?? `file_put failed for ${JSON.stringify(path)}`);
    }
  }

  async getFile(handle: SandboxHandle, path: string): Promise<string | null> {
    assertSandboxRelativePath(path);
    const result = await this.#channel.getFile(handle, path);
    if (!result.success) {
      throw new Error(result.error ?? `file_get failed for ${JSON.stringify(path)}`);
    }
    // A missing file is `content == null` (not an error) -> resolve null.
    return typeof result.content === "string" ? result.content : null;
  }
}

/**
 * FakeBridgeFileChannel — in-memory {@link BridgeFileChannel} for tests. Keyed by
 * `${sandboxId}::${path}` so the conformance "sandbox isolation" case holds. It
 * always succeeds (path rejection happens in {@link BridgeSandboxFiles} before the
 * channel is ever called); a missing file resolves `content: null`.
 */
export class FakeBridgeFileChannel implements BridgeFileChannel {
  readonly #store = new Map<string, string>();

  async putFile(handle: SandboxHandle, path: string, content: string): Promise<FilePutOutcome> {
    this.#store.set(`${handle.sandboxId}::${path}`, content);
    return { success: true, bytes: content.length };
  }

  async getFile(handle: SandboxHandle, path: string): Promise<FileGetOutcome> {
    const value = this.#store.get(`${handle.sandboxId}::${path}`);
    return { success: true, content: value === undefined ? null : value };
  }
}
