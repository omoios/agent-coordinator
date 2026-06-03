// Schema-first OpenAPI 3.1 document for the agent-coordinator control plane.
//
// This is NOT hand-authored: the component schemas are generated from the Zod
// contracts in src/contracts/ via Zod v4's native z.toJSONSchema(). The path
// table describes the existing raw-Hono routes and references those generated
// schemas by $ref, so the request/response shapes stay in lockstep with the
// SDK (whose types are generated from the same contracts).
//
// Served as JSON at GET /openapi.json and rendered at GET /docs.

import { z } from "zod";
import {
  ApiKeySchema,
  CreateApiKeyBodySchema,
  CreateApprovalBodySchema,
  CreateEnvironmentBodySchema,
  CreateSessionBodySchema,
  EnvironmentListSchema,
  EnvironmentProfileSchema,
  EnvironmentSecretStatusSchema,
  ErrorResponseSchema,
  IdentitySchema,
  MessageListSchema,
  MessageRowSchema,
  PostMessageBodySchema,
  RunApprovalSchema,
  RunDetailSchema,
  RunEventRowSchema,
  RunListSchema,
  RunRowSchema,
  SecretListSchema,
  SecretSummarySchema,
  SessionListSchema,
  SessionRowSchema,
  SetSecretBodySchema,
  UpdateSessionBodySchema,
  UserProfileSchema,
} from "./contracts";

// Named component schemas, generated from the Zod contracts. The map key is the
// OpenAPI component name; references below use "#/components/schemas/<key>".
const COMPONENT_SCHEMAS = {
  Error: ErrorResponseSchema,
  Identity: IdentitySchema,
  UserProfile: UserProfileSchema,
  ApiKey: ApiKeySchema,
  CreateApiKeyBody: CreateApiKeyBodySchema,
  Session: SessionRowSchema,
  SessionList: SessionListSchema,
  CreateSessionBody: CreateSessionBodySchema,
  UpdateSessionBody: UpdateSessionBodySchema,
  Message: MessageRowSchema,
  MessageList: MessageListSchema,
  PostMessageBody: PostMessageBodySchema,
  Secret: SecretSummarySchema,
  SecretList: SecretListSchema,
  SetSecretBody: SetSecretBodySchema,
  Run: RunRowSchema,
  RunList: RunListSchema,
  RunDetail: RunDetailSchema,
  RunEvent: RunEventRowSchema,
  RunApproval: RunApprovalSchema,
  CreateApprovalBody: CreateApprovalBodySchema,
  EnvironmentProfile: EnvironmentProfileSchema,
  EnvironmentList: EnvironmentListSchema,
  CreateEnvironmentBody: CreateEnvironmentBodySchema,
  EnvironmentSecretStatus: EnvironmentSecretStatusSchema,
} as const satisfies Record<string, z.ZodType>;

function buildComponentSchemas(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, schema] of Object.entries(COMPONENT_SCHEMAS)) {
    // openapi-3.0 target emits `nullable: true` (vs JSON-Schema `anyOf null`)
    // and omits the $schema dialect marker — both correct for an OAS document.
    out[name] = z.toJSONSchema(schema, {
      target: "openapi-3.0",
      io: "input",
      unrepresentable: "any",
    });
  }
  return out;
}

const ref = (name: keyof typeof COMPONENT_SCHEMAS) =>
  ({ $ref: `#/components/schemas/${name}` }) as const;

export function buildOpenApiDocument(serverUrl: string) {
  const ok = (description: string, schemaName?: keyof typeof COMPONENT_SCHEMAS) => ({
    description,
    ...(schemaName
      ? { content: { "application/json": { schema: ref(schemaName) } } }
      : {}),
  });

  const errorResponse = (description: string) => ({
    description,
    content: { "application/json": { schema: ref("Error") } },
  });

  const jsonBody = (schemaName: keyof typeof COMPONENT_SCHEMAS, required = true) => ({
    required,
    content: { "application/json": { schema: ref(schemaName) } },
  });

  // Every protected route accepts any one of the three schemes.
  const anyAuth = [{ apiKeyHeader: [] }, { bearerAuth: [] }, { cookieAuth: [] }];

  return {
    openapi: "3.1.0",
    info: {
      title: "Agent Coordinator API",
      version: "1.0.0",
      description:
        "Control plane for the hosted coding-agent SDK. Authenticates callers " +
        "and scopes every request to a (userId, organizationId) tuple, then " +
        "routes session traffic to a per-session Durable Object.\n\n" +
        "**Authentication** — every `/api/*` route except `/api/auth/*` accepts " +
        "any one of: an `x-api-key` header, an `Authorization: Bearer <token>` " +
        "header, or a Better Auth session cookie. Precedence is " +
        "x-api-key → Bearer → cookie.\n\n" +
        "**Schema-first** — component schemas are generated from the Zod " +
        "contracts in `src/contracts/`; the same contracts back the generated " +
        "TypeScript SDK in `packages/sdk`.",
    },
    servers: [{ url: serverUrl }],
    tags: [
      { name: "meta", description: "Health and identity" },
      { name: "sessions", description: "Session lifecycle and messaging" },
      { name: "runs", description: "Durable agent-run records and review approvals" },
      { name: "secrets", description: "Per-tenant encrypted secrets" },
      { name: "environments", description: "Repo-bound execution environment profiles" },
      { name: "audit", description: "Organization audit log (owners only)" },
    ],
    paths: {
      "/health": {
        get: {
          tags: ["meta"],
          summary: "Liveness probe",
          security: [],
          responses: {
            "200": {
              description: "Service is up",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { status: { type: "string", example: "ok" } },
                    required: ["status"],
                  },
                },
              },
            },
          },
        },
      },
      "/api/me": {
        get: {
          tags: ["meta"],
          summary: "Resolve the authenticated principal",
          description:
            "Returns the userId and organizationId the request resolves as.",
          security: anyAuth,
          responses: {
            "200": ok("Resolved identity", "Identity"),
            "401": errorResponse("Unauthorized"),
            "403": errorResponse("Organization context invalid"),
          },
        },
      },
      "/api/me/api-key": {
        post: {
          tags: ["meta"],
          summary: "Mint an api-key for the authenticated principal",
          description:
            "Convenience endpoint: any caller requireAuth accepts can mint a " +
            "long-lived api-key scoped to the resolved user + org without the " +
            "cookie dance.",
          security: anyAuth,
          requestBody: jsonBody("CreateApiKeyBody", false),
          responses: {
            "200": ok("Minted key", "ApiKey"),
            "401": errorResponse("Unauthorized"),
            "500": errorResponse("Mint failed"),
          },
        },
      },
      "/api/sessions": {
        get: {
          tags: ["sessions"],
          summary: "List sessions for the caller's organization",
          security: anyAuth,
          responses: {
            "200": ok("Sessions", "SessionList"),
            "401": errorResponse("Unauthorized"),
          },
        },
        post: {
          tags: ["sessions"],
          summary: "Create a session",
          description:
            "repo_owner and repo_name are optional but must appear together. " +
            "When present, the per-session DO is seeded so a later /start can spawn.",
          security: anyAuth,
          requestBody: jsonBody("CreateSessionBody"),
          responses: {
            "201": ok("Created", "Session"),
            "400": errorResponse("Validation error"),
            "401": errorResponse("Unauthorized"),
          },
        },
      },
      "/api/sessions/{id}": {
        parameters: [{ $ref: "#/components/parameters/SessionId" }],
        get: {
          tags: ["sessions"],
          summary: "Get a session",
          security: anyAuth,
          responses: {
            "200": ok("Session", "Session"),
            "404": errorResponse("Not found"),
          },
        },
        patch: {
          tags: ["sessions"],
          summary: "Update a session's title or status",
          security: anyAuth,
          requestBody: jsonBody("UpdateSessionBody"),
          responses: {
            "200": ok("Updated", "Session"),
            "400": errorResponse("No fields to update"),
            "404": errorResponse("Not found"),
          },
        },
        delete: {
          tags: ["sessions"],
          summary: "Delete a session",
          security: anyAuth,
          responses: {
            "204": { description: "Deleted" },
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/start": {
        parameters: [{ $ref: "#/components/parameters/SessionId" }],
        post: {
          tags: ["sessions"],
          summary: "Spawn the sandbox for a session",
          security: anyAuth,
          responses: {
            "200": { description: "Spawning" },
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/stop": {
        parameters: [{ $ref: "#/components/parameters/SessionId" }],
        post: {
          tags: ["sessions"],
          summary: "Stop the running sandbox",
          security: anyAuth,
          responses: {
            "200": { description: "Stopped" },
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/messages": {
        parameters: [{ $ref: "#/components/parameters/SessionId" }],
        get: {
          tags: ["sessions"],
          summary: "List messages in the session FIFO queue",
          security: anyAuth,
          responses: {
            "200": ok("Messages", "MessageList"),
            "404": errorResponse("Not found"),
          },
        },
        post: {
          tags: ["sessions"],
          summary: "Enqueue a message (prompt) for the agent",
          security: anyAuth,
          requestBody: jsonBody("PostMessageBody"),
          responses: {
            "200": ok("Enqueued", "Message"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/messages/{messageId}": {
        parameters: [
          { $ref: "#/components/parameters/SessionId" },
          { $ref: "#/components/parameters/MessageId" },
        ],
        get: {
          tags: ["sessions"],
          summary: "Get a single message",
          security: anyAuth,
          responses: {
            "200": ok("Message", "Message"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/messages/{messageId}/events": {
        parameters: [
          { $ref: "#/components/parameters/SessionId" },
          { $ref: "#/components/parameters/MessageId" },
        ],
        get: {
          tags: ["sessions"],
          summary: "List the event stream for a message",
          security: anyAuth,
          responses: {
            "200": { description: "Events" },
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/sessions/{id}/files": {
        parameters: [{ $ref: "#/components/parameters/SessionId" }],
        post: {
          tags: ["sessions"],
          summary: "Write a file into the running sandbox's /workspace tree",
          description:
            "Path must resolve under /workspace/. 409 if no sandbox is " +
            "currently connected; 502 on bridge failure.",
          security: anyAuth,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    path: { type: "string" },
                    content: { type: "string" },
                    encoding: { type: "string", enum: ["utf8", "base64"] },
                  },
                  required: ["path", "content"],
                },
              },
            },
          },
          responses: {
            "200": { description: "Written" },
            "409": errorResponse("No sandbox connected"),
            "502": errorResponse("Bridge failure"),
          },
        },
      },
      "/api/runs": {
        get: {
          tags: ["runs"],
          summary: "List agent-run records for the caller's organization",
          security: anyAuth,
          responses: {
            "200": ok("Runs", "RunList"),
            "401": errorResponse("Unauthorized"),
          },
        },
      },
      "/api/runs/{id}": {
        parameters: [{ $ref: "#/components/parameters/RunId" }],
        get: {
          tags: ["runs"],
          summary: "Get a run with its events and approvals",
          security: anyAuth,
          responses: {
            "200": ok("Run detail", "RunDetail"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/runs/{id}/approval": {
        parameters: [{ $ref: "#/components/parameters/RunId" }],
        post: {
          tags: ["runs"],
          summary: "Record a review decision (approval) on a run",
          security: anyAuth,
          requestBody: jsonBody("CreateApprovalBody"),
          responses: {
            "200": ok("Approval recorded", "RunApproval"),
            "400": errorResponse("Validation error"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/secrets": {
        get: {
          tags: ["secrets"],
          summary: "List secret keys for the caller's organization",
          description:
            "Returns key names only — never plaintext values. " +
            "Optional query params filter by repo scope.",
          security: anyAuth,
          parameters: [
            {
              name: "repo",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "Filter to secrets scoped to 'owner/name'.",
            },
            {
              name: "scope",
              in: "query",
              required: false,
              schema: {
                type: "string",
                enum: ["org", "repo", "team", "environment", "user"],
              },
              description: "Filter by scope kind.",
            },
          ],
          responses: {
            "200": ok("Secret keys", "SecretList"),
            "400": errorResponse("Malformed repo parameter"),
            "401": errorResponse("Unauthorized"),
          },
        },
      },
      "/api/secrets/{key}": {
        parameters: [{ $ref: "#/components/parameters/SecretKey" }],
        put: {
          tags: ["secrets"],
          summary: "Set (encrypt + store) a secret",
          description:
            "Creates or overwrites a secret. Use ?repo=owner/name to scope " +
            "to a repository. Pass excluded_repos (JSON array of 'owner/name') " +
            "on org-level secrets to exclude specific repos.",
          security: anyAuth,
          parameters: [
            {
              name: "repo",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "Scope this secret to 'owner/name'.",
            },
          ],
          requestBody: jsonBody("SetSecretBody"),
          responses: {
            "200": { description: "Stored" },
            "400": errorResponse("value required / malformed params"),
          },
        },
        delete: {
          tags: ["secrets"],
          summary: "Delete a secret",
          description:
            "Deletes a secret. Use ?repo=owner/name to target a repo-scoped secret.",
          security: anyAuth,
          parameters: [
            {
              name: "repo",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "Target repo-scoped secret at 'owner/name'.",
            },
          ],
          responses: {
            "204": { description: "Deleted" },
            "400": errorResponse("Malformed repo parameter"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/environments": {
        get: {
          tags: ["environments"],
          summary: "List environment profiles for the caller's organization",
          description: "Requires environments:read scope and the environment:read capability.",
          security: anyAuth,
          parameters: [
            {
              name: "repo",
              in: "query",
              required: false,
              schema: { type: "string" },
              description: "Filter to environments for 'owner/name'.",
            },
          ],
          responses: {
            "200": ok("Environment profiles", "EnvironmentList"),
            "400": errorResponse("Malformed repo parameter"),
            "401": errorResponse("Unauthorized"),
            "403": errorResponse("Insufficient scope or role"),
          },
        },
        post: {
          tags: ["environments"],
          summary: "Create an environment profile",
          description:
            "Requires environments:write scope and the environment:create capability " +
            "(owner/admin). An optional teamId must belong to the caller's organization.",
          security: anyAuth,
          requestBody: jsonBody("CreateEnvironmentBody"),
          responses: {
            "201": ok("Created", "EnvironmentProfile"),
            "400": errorResponse("Missing required fields or cross-org teamId"),
            "403": errorResponse("Insufficient scope or role"),
            "409": errorResponse("An environment with this name already exists for the repo"),
          },
        },
      },
      "/api/environments/{id}": {
        parameters: [{ $ref: "#/components/parameters/EnvironmentId" }],
        get: {
          tags: ["environments"],
          summary: "Get an environment profile",
          security: anyAuth,
          responses: {
            "200": ok("Environment profile", "EnvironmentProfile"),
            "403": errorResponse("Insufficient scope or role"),
            "404": errorResponse("Not found"),
          },
        },
        put: {
          tags: ["environments"],
          summary: "Update an environment profile",
          description:
            "Partial update (any subset of the create fields, plus validationStatus). " +
            "Requires environments:write scope and the environment:update capability. " +
            "Appends a version snapshot.",
          security: anyAuth,
          requestBody: jsonBody("CreateEnvironmentBody"),
          responses: {
            "200": ok("Updated", "EnvironmentProfile"),
            "400": errorResponse("Cross-org teamId"),
            "403": errorResponse("Insufficient scope or role"),
            "404": errorResponse("Not found"),
          },
        },
        delete: {
          tags: ["environments"],
          summary: "Delete an environment profile",
          security: anyAuth,
          responses: {
            "204": { description: "Deleted" },
            "403": errorResponse("Insufficient scope or role"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/environments/{id}/secret-status": {
        parameters: [{ $ref: "#/components/parameters/EnvironmentId" }],
        get: {
          tags: ["environments"],
          summary: "Reconcile an environment's required_secrets against the org's secrets",
          description:
            "Returns which declared required secrets are present (org-level minus " +
            "exclusions + repo-scoped) vs missing. KEY NAMES only — never values. " +
            "Requires both environments:read and secrets:read.",
          security: anyAuth,
          responses: {
            "200": ok("Required/present/missing key lists", "EnvironmentSecretStatus"),
            "403": errorResponse("Insufficient scope or role"),
            "404": errorResponse("Not found"),
          },
        },
      },
      "/api/audit": {
        get: {
          tags: ["audit"],
          summary: "List the organization audit log (owners only)",
          security: anyAuth,
          responses: {
            "200": { description: "Audit entries (most recent 50)" },
            "403": errorResponse("Only owners can view audit logs"),
          },
        },
      },
    },
    components: {
      securitySchemes: {
        apiKeyHeader: { type: "apiKey", in: "header", name: "x-api-key" },
        bearerAuth: { type: "http", scheme: "bearer" },
        cookieAuth: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
        },
      },
      parameters: {
        SessionId: {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "Session id",
        },
        MessageId: {
          name: "messageId",
          in: "path",
          required: true,
          schema: { type: "string" },
        },
        SecretKey: {
          name: "key",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "Secret key name",
        },
        EnvironmentId: {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "Environment profile id",
        },
        RunId: {
          name: "id",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "Run id",
        },
      },
      schemas: buildComponentSchemas(),
    },
  };
}

// Minimal HTML shell that renders the spec with Scalar (CDN, no build step).
export function docsHtml(specUrl: string): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Agent Coordinator API</title>
  </head>
  <body>
    <script id="api-reference" data-url="${specUrl}"></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`;
}
