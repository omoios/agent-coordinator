import type { AgentCoordinator } from "./client.js";

export interface FilePutResult {
  success: boolean;
  bytes?: number;
  path?: string;
  error?: string;
}

export interface FilePutOptions {
  /** "utf-8" (default) or "base64". */
  encoding?: "utf-8" | "base64";
}

export class FilesResource {
  constructor(
    private client: AgentCoordinator,
    private sessionId: string,
  ) {}

  /**
   * Drop a file into the session's running sandbox at `path`. Path must
   * resolve under `/workspace/` — the bridge rejects anything outside.
   *
   * Throws `SandboxNotConnected` if the bridge hasn't dialed back yet
   * (call `session.start()` and let it boot first).
   */
  async put(
    path: string,
    content: string,
    opts: FilePutOptions = {},
  ): Promise<FilePutResult> {
    return this.client._call<FilePutResult>(
      `/api/sessions/${this.sessionId}/files`,
      {
        method: "POST",
        body: JSON.stringify({
          path,
          content,
          encoding: opts.encoding ?? "utf-8",
        }),
      },
    );
  }
}
