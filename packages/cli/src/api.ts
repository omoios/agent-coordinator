// Tiny client over the five backend routes the CLI uses. No magic — just fetch.

export interface Config {
  url: string;
  key: string;
  repo: string;        // "owner/name"
  branch: string;
  model: string;
}

export interface Session {
  id: string;
  title: string;
  organizationId: string;
  status: string;
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  id: string;
  author_id: string;
  content: string;
  status: "pending" | "processing" | "completed" | "failed";
  started_at: number | null;
  error_message: string | null;
  created_at: number;
}

export interface SandboxEvent {
  id: string;
  type: string;
  data: Record<string, unknown> | null;
  created_at: number;
}

export function loadConfig(): Config {
  const url = process.env.AC_URL ?? "https://agent-coordinator.kevin-c73.workers.dev";
  const key = process.env.AC_API_KEY;
  if (!key) {
    throw new Error(
      "AC_API_KEY is required. Mint one once with the cookie flow (see README) and export it.",
    );
  }
  return {
    url,
    key,
    repo: process.env.AC_REPO ?? "octocat/Hello-World",
    branch: process.env.AC_BRANCH ?? "master",
    model:
      process.env.AC_MODEL ??
      "fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo",
  };
}

export function createClient(cfg: Config) {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`${cfg.url}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.key,
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`${init.method ?? "GET"} ${path} → ${res.status}: ${body}`);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  return {
    listSessions: () => call<Session[]>("/api/sessions"),

    createSession: (title: string) => {
      const [owner, name] = cfg.repo.split("/");
      if (!owner || !name) {
        throw new Error(`AC_REPO must be "owner/name", got ${JSON.stringify(cfg.repo)}`);
      }
      return call<Session>("/api/sessions", {
        method: "POST",
        body: JSON.stringify({
          title,
          repo_owner: owner,
          repo_name: name,
          base_branch: cfg.branch,
          model: cfg.model,
        }),
      });
    },

    startSession: (sessionId: string) =>
      call<{ success: boolean; status: string }>(`/api/sessions/${sessionId}/start`, {
        method: "POST",
      }),

    postMessage: (sessionId: string, content: string, authorId = "agentctl") =>
      call<Message>(`/api/sessions/${sessionId}/messages`, {
        method: "POST",
        body: JSON.stringify({ author_id: authorId, content }),
      }),

    getMessage: (sessionId: string, messageId: string) =>
      call<Message>(`/api/sessions/${sessionId}/messages/${messageId}`),

    getEvents: (sessionId: string, messageId: string) =>
      call<SandboxEvent[]>(`/api/sessions/${sessionId}/messages/${messageId}/events`),
  };
}

export type Client = ReturnType<typeof createClient>;
