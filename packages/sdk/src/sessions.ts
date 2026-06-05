import type { AgentCoordinator } from "./client.js";
import { FilesResource } from "./files.js";
import type {
  CreateSessionInput,
  EventRow,
  MessageHistory,
  MessageRow,
  RepoSpec,
  SessionRow,
  StreamEvent,
  StreamOptions,
  UpdateSessionInput,
} from "./types.js";

interface RepoFields {
  owner: string;
  name: string;
  branch: string;
}

function parseRepo(spec: RepoSpec | undefined): RepoFields | null {
  if (!spec) return null;
  if (typeof spec === "string") {
    const slash = spec.indexOf("/");
    if (slash <= 0 || slash === spec.length - 1) {
      throw new Error(
        `repo string must look like "owner/name", got ${JSON.stringify(spec)}`,
      );
    }
    return { owner: spec.slice(0, slash), name: spec.slice(slash + 1), branch: "main" };
  }
  if (!spec.owner || !spec.name) {
    throw new Error("repo object requires both owner and name");
  }
  return { owner: spec.owner, name: spec.name, branch: spec.branch ?? "main" };
}

export class SessionsResource {
  constructor(private client: AgentCoordinator) {}

  async create(input: CreateSessionInput): Promise<Session> {
    const repo = parseRepo(input.repo);
    const body: Record<string, unknown> = { title: input.title };
    if (repo) {
      body.repo_owner = repo.owner;
      body.repo_name = repo.name;
      body.base_branch = repo.branch;
    }
    if (input.model) body.model = input.model;
    if (input.reasoningEffort) body.reasoning_effort = input.reasoningEffort;
    if (input.environmentProfileId) {
      body.environment_profile_id = input.environmentProfileId;
    }

    const row = await this.client._call<SessionRow>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return new Session(this.client, row);
  }

  async list(): Promise<Session[]> {
    const rows = await this.client._call<SessionRow[]>("/api/sessions");
    return rows.map((r) => new Session(this.client, r));
  }

  /** Cheap handle without a network round-trip. Use `fetch()` to refresh from D1. */
  get(id: string): Session {
    return new Session(this.client, { id } as SessionRow);
  }

  async fetch(id: string): Promise<Session> {
    const row = await this.client._call<SessionRow>(`/api/sessions/${id}`);
    return new Session(this.client, row);
  }

  async delete(id: string): Promise<void> {
    await this.client._call(`/api/sessions/${id}`, { method: "DELETE" });
  }

  /** Patch session metadata (title, status). Returns the updated row. */
  async update(id: string, body: UpdateSessionInput): Promise<SessionRow> {
    return this.client._call<SessionRow>(`/api/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  }
}

export class Session {
  readonly files: FilesResource;

  constructor(
    private client: AgentCoordinator,
    /** Last-known D1 session row. May be partial if obtained via `get(id)`. */
    public row: Partial<SessionRow> & { id: string },
  ) {
    this.files = new FilesResource(this.client, this.id);
  }

  get id(): string {
    return this.row.id;
  }

  /** Refresh the in-memory row from D1. */
  async refresh(): Promise<this> {
    this.row = await this.client._call<SessionRow>(`/api/sessions/${this.id}`);
    return this;
  }

  /** Fire-and-forget Modal sandbox spawn. Returns immediately with `status: "spawning"`. */
  async start(): Promise<{ success: boolean; status: string }> {
    return this.client._call(`/api/sessions/${this.id}/start`, { method: "POST" });
  }

  /**
   * Send a prompt and resolve with the final assistant text once the run
   * completes. Internally uses `stream()` and concatenates token events.
   */
  async ask(prompt: string, opts: StreamOptions = {}): Promise<string> {
    let final = "";
    for await (const ev of this.stream(prompt, opts)) {
      if (ev.type === "token") final = ev.accumulated;
      if (ev.type === "done") {
        // `done.text` is authoritative — message.part.updated may have
        // overwritten it after the last token event.
        final = ev.text || final;
        return final;
      }
    }
    return final;
  }

  /**
   * Send a prompt and yield typed events as they arrive (token deltas,
   * reasoning, tool calls, step boundaries, done).
   */
  stream(prompt: string, opts: StreamOptions = {}): AsyncGenerator<StreamEvent, void, void> {
    return this.client._runPrompt(
      this.client,
      this.id,
      prompt,
      opts.authorId ?? "sdk",
      opts.signal,
      opts.timeoutMs ?? 180_000,
    );
  }

  /** Cancel the currently-processing message, if any. */
  async stop(): Promise<void> {
    await this.client._call(`/api/sessions/${this.id}/stop`, { method: "POST" });
  }

  /**
   * List the persisted inbound messages for this session, oldest first.
   * Backs history rehydration when a session is re-entered without a live
   * socket. `GET /api/sessions/:id/messages`.
   */
  async messages(): Promise<MessageRow[]> {
    return this.client._call<MessageRow[]>(`/api/sessions/${this.id}/messages`);
  }

  /**
   * The persisted agent event log for a single message, oldest first — the
   * same token/reasoning/tool_call stream broadcast live, now replayable.
   * `GET /api/sessions/:id/messages/:messageId/events`.
   */
  async messageEvents(messageId: string): Promise<EventRow[]> {
    return this.client._call<EventRow[]>(
      `/api/sessions/${this.id}/messages/${messageId}/events`,
    );
  }

  /**
   * Full conversation history: every inbound message paired with its persisted
   * agent event log, in order. The event logs are fetched concurrently. Used to
   * rehydrate a thread (user prompts + reconstructed assistant turns) on
   * session re-entry.
   */
  async history(): Promise<MessageHistory[]> {
    const messages = await this.messages();
    const events = await Promise.all(
      messages.map((m) => this.messageEvents(m.id)),
    );
    return messages.map((message, i) => ({ message, events: events[i] }));
  }
}
