import { fromResponse } from "./errors.js";
import type { Me, StreamEvent } from "./types.js";
import { SessionsResource } from "./sessions.js";
import { SecretsResource } from "./secrets.js";
import { EnvironmentsResource } from "./environments.js";
import { AuthResource } from "./auth.js";
import { RunsResource } from "./runs.js";
import { UsageResource } from "./usage.js";
import { AuditResource } from "./audit.js";
import { GithubResource } from "./github.js";
import { ModelsResource } from "./models.js";

export interface ClientOptions {
  /** x-api-key minted via /api/auth/api-key/create. Required. */
  apiKey: string;
  /**
   * Control-plane base URL — REQUIRED. There is no default deployment: the
   * caller must say which control plane to talk to (e.g. http://localhost:8789
   * for local dev, or your own deployed worker). Forcing this prevents a
   * misconfigured client from silently sending traffic to the wrong
   * environment (e.g. a local dev session talking to production).
   */
  url: string;
  /** Custom fetch implementation (useful for tests / non-standard runtimes). */
  fetch?: typeof fetch;
}

/**
 * Internal runPrompt contract. Each platform entry (node / browser)
 * supplies its own implementation. Consumers should not construct this
 * directly — `new AgentCoordinator(...)` from the package root binds it.
 *
 * @internal
 */
export type RunPromptFn = (
  client: AgentCoordinator,
  sessionId: string,
  prompt: string,
  authorId: string,
  signal: AbortSignal | undefined,
  timeoutMs: number,
) => AsyncGenerator<StreamEvent, void, void>;

/** @internal — options passed to the base class by platform entries. */
export interface PlatformClientOptions extends ClientOptions {
  _runPrompt: RunPromptFn;
}

export class AgentCoordinator {
  readonly url: string;
  readonly apiKey: string;
  readonly sessions: SessionsResource;
  readonly secrets: SecretsResource;
  readonly environments: EnvironmentsResource;
  readonly auth: AuthResource;
  readonly runs: RunsResource;
  readonly usage: UsageResource;
  readonly audit: AuditResource;
  readonly github: GithubResource;
  readonly models: ModelsResource;

  /** @internal — exposed for resources to share the configured fetch. */
  readonly _fetch: typeof fetch;
  /** @internal — platform-specific WS streaming impl, injected by the entry. */
  readonly _runPrompt: RunPromptFn;

  constructor(opts: PlatformClientOptions) {
    if (!opts.apiKey) {
      throw new Error("AgentCoordinator: apiKey is required");
    }
    if (typeof opts._runPrompt !== "function") {
      throw new Error(
        "AgentCoordinator: missing _runPrompt — import from '@agent-coordinator/sdk', not internal paths",
      );
    }
    this.apiKey = opts.apiKey;
    if (!opts.url) {
      throw new Error(
        "AgentCoordinator: url is required — pass the control-plane base URL " +
          "(e.g. http://localhost:8789 for local dev, or your deployed worker).",
      );
    }
    this.url = opts.url.replace(/\/+$/, "");
    this._fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this._runPrompt = opts._runPrompt;

    this.sessions = new SessionsResource(this);
    this.secrets = new SecretsResource(this);
    this.environments = new EnvironmentsResource(this);
    this.auth = new AuthResource(this);
    this.runs = new RunsResource(this);
    this.usage = new UsageResource(this);
    this.audit = new AuditResource(this);
    this.github = new GithubResource(this);
    this.models = new ModelsResource(this);
  }

  /** Sanity check — returns the userId/organizationId the api-key resolves to. */
  async me(): Promise<Me> {
    return this._call<Me>("/api/me");
  }

  /**
   * Internal HTTP helper. Adds x-api-key, sets Content-Type for bodies,
   * throws a typed error on non-2xx, returns parsed JSON (or undefined on 204).
   *
   * @internal
   */
  async _call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set("x-api-key", this.apiKey);
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const res = await this._fetch(`${this.url}${path}`, { ...init, headers });
    if (!res.ok) throw await fromResponse(res, path);
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get("content-type") ?? "";
    if (ct.includes("application/json")) return (await res.json()) as T;
    return (await res.text()) as unknown as T;
  }
}
