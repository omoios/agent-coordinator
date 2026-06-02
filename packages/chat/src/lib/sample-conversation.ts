/**
 * Sample conversation data modeling every coding agent interaction type.
 *
 * This file defines the complete taxonomy of message parts a coding agent
 * can produce. Each part type maps to a specific UI component/card.
 *
 * Part Types:
 *   text          — plain markdown text from the assistant
 *   reasoning     — collapsible thinking block
 *   tool-call     — the agent invoking a tool (shows name + args)
 *   tool-result   — the tool's output (shows result/status)
 *   file-read     — file content display with path + line range
 *   file-edit     — diff view with added/removed lines
 *   file-create   — new file creation indicator
 *   terminal      — command execution with stdout/stderr
 *   skill-load    — skill invocation card
 *   mcp-call      — MCP tool invocation
 *   sub-agent     — spawned agent indicator
 *   question      — interactive question with options
 *   error         — error display
 *   activity      — summary chip ("Read 6 files, ran 2 commands")
 */

// ──────────────────────────────────────────────────────────
// Part type definitions
// ──────────────────────────────────────────────────────────

export type PartType =
  | "text"
  | "reasoning"
  | "tool-call"
  | "tool-result"
  | "file-read"
  | "file-edit"
  | "file-create"
  | "terminal"
  | "skill-load"
  | "mcp-call"
  | "sub-agent"
  | "question"
  | "error"
  | "activity"
  | "search-result"
  | "web-result";

export interface TextPart {
  type: "text";
  content: string;
}

export interface ReasoningPart {
  type: "reasoning";
  content: string;
  /** Line count shown in collapsed state */
  lineCount?: number;
  /** Char count shown in collapsed state */
  charCount?: number;
}

export interface ToolCallPart {
  type: "tool-call";
  toolName: string;
  args: Record<string, unknown>;
  status: "pending" | "running" | "complete" | "error";
}

export interface ToolResultPart {
  type: "tool-result";
  toolName: string;
  result: string;
  status: "success" | "error";
  durationMs?: number;
}

export interface FileReadPart {
  type: "file-read";
  filePath: string;
  startLine?: number;
  endLine?: number;
  language?: string;
  content: string;
}

export interface DiffLine {
  type: "added" | "removed" | "context";
  lineNumber?: number;
  content: string;
}

export interface FileEditPart {
  type: "file-edit";
  filePath: string;
  addedCount: number;
  removedCount: number;
  hunks: DiffLine[];
}

export interface FileCreatePart {
  type: "file-create";
  filePath: string;
  language?: string;
}

export interface TerminalPart {
  type: "terminal";
  command: string;
  stdout?: string;
  stderr?: string;
  exitCode: number;
  durationMs?: number;
}

export interface SkillLoadPart {
  type: "skill-load";
  skillName: string;
  description?: string;
}

export interface McpCallPart {
  type: "mcp-call";
  serverName: string;
  toolName: string;
  args: Record<string, unknown>;
  result?: string;
}

export interface SubAgentPart {
  type: "sub-agent";
  agentName: string;
  description: string;
  status: "spawning" | "running" | "complete" | "error";
}

export interface QuestionPart {
  type: "question";
  question: string;
  options: { label: string; description?: string; recommended?: boolean }[];
  multiple?: boolean;
}

export interface ErrorPart {
  type: "error";
  message: string;
  stack?: string;
}

export interface ActivityPart {
  type: "activity";
  summary: string;
  details: string[];
}

export interface SearchResultPart {
  type: "search-result";
  toolName: "grep" | "glob" | "list";
  pattern?: string;
  filePath?: string;
  result: string;
  matchCount?: number;
}

export interface WebResultPart {
  type: "web-result";
  toolName: "webfetch" | "websearch";
  url?: string;
  query?: string;
  result: string;
  byteCount?: number;
}

export type MessagePart =
  | TextPart
  | ReasoningPart
  | ToolCallPart
  | ToolResultPart
  | FileReadPart
  | FileEditPart
  | FileCreatePart
  | TerminalPart
  | SkillLoadPart
  | McpCallPart
  | SubAgentPart
  | QuestionPart
  | ErrorPart
  | ActivityPart
  | SearchResultPart
  | WebResultPart;

export interface Message {
  role: "user" | "assistant";
  parts: MessagePart[];
}

// ──────────────────────────────────────────────────────────
// Sample conversation: full coding agent session
// ──────────────────────────────────────────────────────────

export const SAMPLE_CONVERSATION: Message[] = [
  // ── User message ──
  {
    role: "user",
    parts: [
      {
        type: "text",
        content:
          "Add a rate limiter middleware to the API. Use a sliding window algorithm, 100 requests per minute per IP. Add proper headers too.",
      },
    ],
  },

  // ── Assistant: thinking + analysis ──
  {
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        content:
          "Let me analyze the codebase to understand the middleware chain and find where to add the rate limiter. I need to check the existing auth middleware placement, the Hono router setup, and whether there's already any rate limiting infrastructure.",
        lineCount: 8,
        charCount: 247,
      },
      {
        type: "activity",
        summary: "Found files, read 3 files, ran 2 commands",
        details: [
          "Read src/app.ts",
          "Read src/middleware/auth.ts",
          "Read package.json",
          "Ran grep for 'rate.limit'",
          "Ran grep for 'middleware'",
        ],
      },
      {
        type: "text",
        content:
          "I can see the middleware chain in `src/app.ts`. Auth middleware is at line 42. I'll add the rate limiter before auth since it should reject abusive traffic before any auth processing. Let me check if there's a shared types file for middleware config.",
      },
    ],
  },

  // ── Assistant: reading files ──
  {
    role: "assistant",
    parts: [
      {
        type: "file-read",
        filePath: "src/app.ts",
        startLine: 38,
        endLine: 55,
        language: "typescript",
        content: `const app = new Hono<{ Bindings: Env }>();

// Global middleware
app.use("*", cors());
app.use("*", logger());

// Auth middleware
app.use("/api/*", async (c, next) => {
  const auth = createAuth({ DB: c.env.DB });
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  c.set("user", session.user);
  await next();
});`,
      },
    ],
  },

  // ── Assistant: running a command + search results ──
  {
    role: "assistant",
    parts: [
      {
        type: "terminal",
        command: "grep -rn 'rate' src/ --include='*.ts'",
        stdout: "src/middleware/rate-limiter.ts:1:  // TODO: implement",
        exitCode: 0,
        durationMs: 45,
      },
      {
        type: "search-result",
        toolName: "grep",
        pattern: "rate",
        filePath: "src/",
        result: "src/middleware/rate-limiter.ts\n  Line 1: // TODO: implement",
        matchCount: 1,
      },
    ],
  },

  // ── Assistant: loading a skill ──
  {
    role: "assistant",
    parts: [
      {
        type: "skill-load",
        skillName: "postgres-patterns",
        description:
          "Loading PostgreSQL patterns for sliding window rate limiter implementation",
      },
      {
        type: "text",
        content:
          "I found a TODO placeholder at `src/middleware/rate-limiter.ts`. I'll implement the sliding window algorithm there and wire it into the middleware chain. Let me also check the existing store infrastructure to decide between in-memory or D1-backed tracking.",
      },
    ],
  },

  // ── Assistant: file create ──
  {
    role: "assistant",
    parts: [
      {
        type: "file-create",
        filePath: "src/middleware/rate-limiter.ts",
        language: "typescript",
      },
      {
        type: "file-edit",
        filePath: "src/middleware/rate-limiter.ts",
        addedCount: 42,
        removedCount: 1,
        hunks: [
          { type: "context", content: "// Sliding window rate limiter" },
          { type: "removed", content: "// TODO: implement" },
          {
            type: "added",
            content: "import { HTTPException } from 'hono/http-exception';",
          },
          { type: "added", content: "" },
          {
            type: "added",
            content:
              "interface RateLimitConfig { windowMs: number; maxRequests: number; }",
          },
          { type: "added", content: "" },
          {
            type: "added",
            content:
              "export function rateLimiter(config: RateLimitConfig) { ... }",
          },
        ],
      },
    ],
  },

  // ── Assistant: editing existing file ──
  {
    role: "assistant",
    parts: [
      {
        type: "tool-call",
        toolName: "edit",
        args: { file: "src/app.ts", line: 39, new: 'import { rateLimiter } from "./middleware/rate-limiter";' },
        status: "complete",
      },
      {
        type: "file-edit",
        filePath: "src/app.ts",
        addedCount: 3,
        removedCount: 0,
        hunks: [
          {
            type: "added",
            content:
              'import { rateLimiter } from "./middleware/rate-limiter";',
          },
          { type: "context", content: "" },
          { type: "context", content: "// Global middleware" },
          {
            type: "added",
            content:
              'app.use("*", rateLimiter({ windowMs: 60_000, maxRequests: 100 }));',
          },
        ],
      },
    ],
  },

  // ── User: follow-up ──
  {
    role: "user",
    parts: [
      {
        type: "text",
        content: "Now add tests for it. Cover normal usage, exceeding the limit, and the X-RateLimit headers.",
      },
    ],
  },

  // ── Assistant: thinking + MCP call ──
  {
    role: "assistant",
    parts: [
      {
        type: "reasoning",
        content:
          "I need to write tests for the rate limiter. The existing test infrastructure uses Vitest with the Cloudflare Workers pool. Let me check the existing test patterns and then use the MCP code-review tool to verify the implementation before writing tests.",
        lineCount: 5,
        charCount: 189,
      },
      {
        type: "mcp-call",
        serverName: "code-review-graph",
        toolName: "get_impact_radius",
        args: { file: "src/middleware/rate-limiter.ts" },
        result: "No callers yet — new module. Import sites: src/app.ts:39",
      },
      {
        type: "web-result",
        toolName: "webfetch",
        url: "https://developers.cloudflare.com/workers/runtime-apis/rate-limit/",
        result:
          "Cloudflare Workers rate limiting binding: configure a [[ratelimits]] section in wrangler.toml with a namespace_id, simple { limit, period } config. The limit() method returns { success: boolean }. See https://developers.cloudflare.com/workers/runtime-apis/rate-limit/ for the full API.",
        byteCount: 2048,
      },
      {
        type: "text",
        content:
          "Good — the rate limiter is only imported in `src/app.ts`. I'll create a test file following the existing Vitest + Workers pool pattern. Let me also spawn a sub-agent to handle the test generation in parallel.",
      },
    ],
  },

  // ── Assistant: sub-agent spawn ──
  {
    role: "assistant",
    parts: [
      {
        type: "sub-agent",
        agentName: "Sisyphus-Junior",
        description: "Writing rate limiter tests (Vitest + Workers pool)",
        status: "running",
      },
    ],
  },

  // ── Assistant: tool result from sub-agent ──
  {
    role: "assistant",
    parts: [
      {
        type: "tool-result",
        toolName: "sub-agent",
        result: "8/8 tests passing in 1.2s",
        status: "success",
        durationMs: 45000,
      },
      {
        type: "activity",
        summary: "Created 1 file, edited 2 files, ran tests",
        details: [
          "Created test/rate-limiter.test.ts",
          "Edited src/middleware/rate-limiter.ts",
          "Edited src/app.ts",
          "Ran npm test — 8/8 passing",
        ],
      },
      {
        type: "text",
        content:
          "All tests pass. Here's what's covered:\n\n- **Normal requests** pass through with correct `X-RateLimit-*` headers\n- **Exceeding the limit** returns 429 with `Retry-After` header\n- **Window reset** allows new requests after the window expires\n- **Multiple IPs** are tracked independently\n\nThe rate limiter is ready to deploy. Want me to run the full build to confirm no type errors?",
      },
    ],
  },

  // ── User: question interaction ──
  {
    role: "user",
    parts: [
      {
        type: "text",
        content: "Yes, run the build. Also — should we back this with D1 or keep it in-memory for now?",
      },
    ],
  },

  // ── Assistant: build + interactive question ──
  {
    role: "assistant",
    parts: [
      {
        type: "terminal",
        command: "npm run build",
        stdout:
          "vite v8.0.14 building worker environment...\n✓ built in 342ms\n✓ built in 128ms",
        exitCode: 0,
        durationMs: 470,
      },
      {
        type: "tool-call",
        toolName: "npx tsc --noEmit",
        args: {},
        status: "complete",
      },
      {
        type: "text",
        content:
          "Build and typecheck both pass clean. Now for the persistence question — here are the tradeoffs:",
      },
      {
        type: "question",
        question:
          "Should the rate limiter use in-memory storage or D1-backed storage?",
        options: [
          {
            label: "In-memory (Recommended)",
            description:
              "Simpler, faster, works across Workers instances. Resets on cold start. Good for v1.",
          },
          {
            label: "D1-backed",
            description:
              "Persists across restarts, shared across Workers. Adds DB latency. Better for production.",
          },
          {
            label: "KV-backed",
            description:
              " eventual consistency is fine for rate limits. Slightly more complex than D1.",
          },
        ],
      },
    ],
  },

  // ── Assistant: error scenario ──
  {
    role: "assistant",
    parts: [
      {
        type: "error",
        message:
          "Warning: D1-backed approach requires a migration. Current D1 schema has no rate_limit table.",
        stack: undefined,
      },
      {
        type: "text",
        content:
          "Note that D1 would require adding a `rate_limits` table. For v1, in-memory is the pragmatic choice — it's stateless, fast, and the cold-start reset is acceptable for rate limiting (worst case: a brief window where limits are relaxed). We can upgrade to D1 later if needed.",
      },
    ],
  },
];

// ──────────────────────────────────────────────────────────
// Helper: get all unique part types in a conversation
// ──────────────────────────────────────────────────────────

export function getPartTypesUsed(conv: Message[]): PartType[] {
  const types = new Set<PartType>();
  for (const msg of conv) {
    for (const part of msg.parts) {
      types.add(part.type);
    }
  }
  return Array.from(types);
}

// ──────────────────────────────────────────────────────────
// Helper: count total parts by type
// ──────────────────────────────────────────────────────────

export function countPartsByType(conv: Message[]): Record<PartType, number> {
  const counts: Record<string, number> = {};
  for (const msg of conv) {
    for (const part of msg.parts) {
      counts[part.type] = (counts[part.type] || 0) + 1;
    }
  }
  return counts as Record<PartType, number>;
}
