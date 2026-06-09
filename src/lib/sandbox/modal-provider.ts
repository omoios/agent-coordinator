import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SandboxState,
  SandboxStatus,
  SnapshotRef,
  SnapshotReason,
} from "./provider";
import { generateModalToken } from "../modal-auth";
import { modalEndpointUrl } from "../modal";

/**
 * Runtime config for the Modal HTTP API client.
 * The orchestrator injects this — the provider never reads env directly.
 */
export interface ModalConfig {
  apiUrl: string;
  apiSecret: string;
  controlPlaneUrl?: string;
}

export class ModalProvider implements SandboxProvider {
  readonly name = "modal";

  #config: ModalConfig;

  constructor(config?: ModalConfig) {
    this.#config = config ?? { apiUrl: "", apiSecret: "" };
  }

  // ---------------------------------------------------------------------------
  // SandboxProvider contract
  // ---------------------------------------------------------------------------

  async create(
    contract: AgentRunContract,
    opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const [repoOwner, repoName] = contract.repo.fullName.split("/", 2);
    const sandboxId = settingsSandboxId(opts);

    // Modal's pydantic schema expects snake_case keys.
    const body: Record<string, unknown> = {
      session_id: contract.runId,
      sandbox_id: sandboxId,
      repo_owner: repoOwner,
      repo_name: repoName,
      branch: contract.repo.workingBranch || contract.repo.baseBranch,
      control_plane_url: this.#config.controlPlaneUrl ?? "",
      sandbox_auth_token: opts.sandboxAuthToken,
      provider: this.name,
      model: contract.model.defaultRoute,
      timeout_seconds: opts.timeoutSeconds,
    };

    // Optional fields — undefined is omitted by JSON.stringify.
    if (
      opts.userEnvVars &&
      Object.keys(opts.userEnvVars as object).length > 0
    ) {
      body.user_env_vars = { ...opts.userEnvVars };
    }
    if (opts.cloneToken) body.clone_token = opts.cloneToken;
    if (opts.repoImageId != null) body.repo_image_id = opts.repoImageId;
    if (opts.codeServerEnabled != null) {
      body.code_server_enabled = opts.codeServerEnabled;
    }
    if (opts.settings) body.sandbox_settings = { ...opts.settings };
    if (opts.snapshotRef) body.snapshot_image_id = opts.snapshotRef.ref;

    const data = await this.#post("api_create_sandbox", body);
    if (data === null) {
      throw new Error(
        "Modal api_create_sandbox returned 404 — sandbox provisioning failed",
      );
    }


    return {
      provider: this.name,
      sandboxId,
      providerObjectId: strVal(data.modal_object_id, ""),
      codeServerUrl: strOpt(data.code_server_url),
      ttydUrl: strOpt(data.ttyd_url),
    };
  }

  async restore(
    contract: AgentRunContract,
    snapshot: SnapshotRef,
    opts: CreateOpts,
  ): Promise<SandboxHandle> {
    const [repoOwner, repoName] = contract.repo.fullName.split("/", 2);
    const sandboxId = settingsSandboxId(opts);
    const body: Record<string, unknown> = {
      snapshot_image_id: snapshot.ref,
      sandbox_id: sandboxId,
      control_plane_url: this.#config.controlPlaneUrl ?? "",
      sandbox_auth_token: opts.sandboxAuthToken,
      timeout_seconds: opts.timeoutSeconds,
      session_config: {
        session_id: contract.runId,
        repo_owner: repoOwner,
        repo_name: repoName,
        branch: contract.repo.workingBranch || contract.repo.baseBranch,
        provider: this.name,
        model: contract.model.defaultRoute,
      },
    };
    if (opts.userEnvVars && Object.keys(opts.userEnvVars as object).length > 0) {
      body.user_env_vars = { ...opts.userEnvVars };
    }
    if (opts.codeServerEnabled != null) {
      body.code_server_enabled = opts.codeServerEnabled;
    }
    if (opts.settings) {
      body.sandbox_settings = { ...opts.settings };
    }
    const data = await this.#post("api_restore_sandbox", body);
    if (data === null) {
      throw new Error(
        "Modal api_restore_sandbox returned 404 — sandbox restore failed",
      );
    }
    return {
      provider: this.name,
      sandboxId,
      providerObjectId: strVal(data.modal_object_id, ""),
      codeServerUrl: strOpt(data.code_server_url),
      ttydUrl: strOpt(data.ttyd_url),
    };
  }

  async snapshot(
    handle: SandboxHandle,
    reason: SnapshotReason,
  ): Promise<SnapshotRef> {
    const data = await this.#post("api_snapshot_sandbox", {
      sandbox_id: handle.providerObjectId,
      reason,
    });
    if (data === null) {
      throw new Error(
        "Modal api_snapshot_sandbox returned 404 — sandbox not found",
      );
    }


    return {
      provider: this.name,
      ref: strVal(data.image_id),
      runId: handle.sandboxId,
      takenAt: Date.now(),
      reason,
    };
  }

  async reattach(
    handle: SandboxHandle,
  ): Promise<SandboxHandle | null> {
    const data = await this.#post("api_sandbox_lifecycle", {
      action: "status",
      sandbox_id: handle.providerObjectId,
    });
    if (data === null) return null;

    // Terminal / unreachable states → treat as gone.
    const status = strOpt(data.status);
    if (
      status == null ||
      status === "destroyed" ||
      status === "failed" ||
      status === "timed_out" ||
      status === "stopped"
    ) {
      return null;
    }

    return {
      provider: this.name,
      sandboxId: handle.sandboxId,
      providerObjectId: strVal(data.modal_object_id, handle.providerObjectId),
      codeServerUrl: strOpt(data.code_server_url),
      ttydUrl: strOpt(data.ttyd_url),
    };
  }

  async stop(_handle: SandboxHandle): Promise<void> {
    await this.#post("api_sandbox_lifecycle", {
      action: "stop",
      sandbox_id: _handle.providerObjectId,
    });
  }

  async destroy(handle: SandboxHandle): Promise<void> {
    // Hard teardown — force flag tells Modal not to attempt graceful shutdown.
    await this.#post("api_sandbox_lifecycle", {
      action: "stop",
      sandbox_id: handle.providerObjectId,
      force: true,
    });
  }
  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> {
    const data = await this.#post("api_sandbox_lifecycle", {
      action: "status",
      sandbox_id: handle.providerObjectId,
    });
    if (data === null) {
      return { state: "destroyed", lastHeartbeatAt: null };
    }

    const status = strOpt(data.status) ?? "";
    return {
      state: mapModalStatus(status),
      lastHeartbeatAt:
        data.last_heartbeat_at != null
          ? Number(data.last_heartbeat_at)
          : null,
      detail: strOpt(data.detail),
    };
  }

  // ---------------------------------------------------------------------------
  // HTTP helper
  // ---------------------------------------------------------------------------

  /**
   * POST to a Modal function endpoint with HMAC auth.
   * Returns the response `.data` dict (flat) or `null` for 404.
   * Throws on non-ok, non-404 status.
   */
  async #post(
    fnName: string,
    body: unknown,
  ): Promise<Record<string, unknown> | null> {
    const url = modalEndpointUrl(this.#config.apiUrl, fnName);
    const auth = await generateModalToken(this.#config.apiSecret);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: auth,
        // Fresh correlation IDs for each outbound call.
        "x-trace-id": crypto.randomUUID(),
        "x-request-id": crypto.randomUUID().slice(0, 8),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      if (response.status === 404) return null;
      const errorText = await response.text();
      throw new Error(
        `Modal API error (${fnName}): ${response.status} ${errorText}`,
      );
    }

    // 204 No Content (e.g. stop) — treat as empty success.
    if (response.status === 204) return {};

    try {
      const json = (await response.json()) as {
        data?: Record<string, unknown>;
      };
      return json.data ?? {};
    } catch {
      return {};
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level helpers (no instance state)
// ---------------------------------------------------------------------------

/** Derive sandbox id from opts.settings.sandboxId or a random UUID. */
function settingsSandboxId(opts: CreateOpts): string {
  const sid = opts.settings?.sandboxId;
  return typeof sid === "string" && sid.length > 0 ? sid : crypto.randomUUID();
}

/** Read an unknown value as a non-empty string, or return `fallback`. */
function strVal(v: unknown, fallback = ""): string {
  return typeof v === "string" && v.length > 0 ? v : fallback;
}

/** Read an unknown value as a non-empty string, or return `undefined`. */
function strOpt(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** Map a Modal status string to a canonical SandboxState. Unknown → `"failed"`. */
function mapModalStatus(status: string): SandboxState {
  const lowered = status.toLowerCase();
  if (lowered === "running") return "running";
  // get_sandbox_by_id hardcodes READY for any reachable sandbox, and the warm
  // path reports warming/syncing — all "the box is up", not terminal.
  if (lowered === "ready") return "running";
  if (lowered === "warming") return "booting";
  if (lowered === "syncing") return "bootstrapping";
  if (lowered === "starting" || lowered === "booting") return "booting";
  if (lowered === "stopping" || lowered === "cancelling") return "cancelling";
  if (lowered === "stopped" || lowered === "completed") return "completed";
  if (lowered === "failed") return "failed";
  if (lowered === "timed_out" || lowered === "timeout") return "timed_out";
  if (lowered === "destroyed") return "destroyed";
  return "failed";
}
