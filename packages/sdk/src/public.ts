// Shared public surface used by both the node and browser entries. The
// AgentCoordinator class itself is re-exported from each entry with the
// matching platform-specific runPrompt baked in; everything else is
// runtime-agnostic and lives here.

export type { ClientOptions } from "./client.js";

export { Session, SessionsResource } from "./sessions.js";
export { FilesResource } from "./files.js";
export { SecretsResource } from "./secrets.js";
export { AuthResource, ApiKeysResource } from "./auth.js";
export { RunsResource } from "./runs.js";
export { EnvironmentsResource } from "./environments.js";
export type { ListEnvironmentsOptions } from "./environments.js";
export type {
  CreateApiKeyInput,
  CreateApiKeyResult,
} from "./auth.js";
export type { FilePutOptions, FilePutResult } from "./files.js";

export {
  AgentCoordinatorError,
  Unauthorized,
  NotFound,
  SandboxNotConnected,
  RunTimeout,
  BridgeError,
} from "./errors.js";

export type {
  Me,
  SessionRow,
  MessageRow,
  RunRow,
  RunEventRow,
  RunDetail,
  RunApproval,
  RunDecision,
  ApproveRunInput,
  EnvironmentProfile,
  EnvironmentInput,
  EnvironmentSecretStatus,
  SecretSummary,
  RepoSpec,
  CreateSessionInput,
  PostMessageInput,
  StreamOptions,
  StreamEvent,
  StreamTokenEvent,
  StreamReasoningEvent,
  StreamToolCallEvent,
  StreamStepEvent,
  StreamErrorEvent,
  StreamDoneEvent,
} from "./types.js";
