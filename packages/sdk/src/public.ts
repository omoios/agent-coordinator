// Shared public surface used by both the node and browser entries. The
// AgentCoordinator class itself is re-exported from each entry with the
// matching platform-specific runPrompt baked in; everything else is
// runtime-agnostic and lives here.

export type {
	ApiKeyListEntry,
	CreateApiKeyInput,
	CreateApiKeyResult,
	ListApiKeysResult,
	MintApiKeyInput,
	MintApiKeyResult,
} from "./auth.js";

export { ApiKeysResource, AuthResource } from "./auth.js";
export type { AuditEntry } from "./audit.js";
export { AuditResource } from "./audit.js";
export type { ClientOptions } from "./client.js";
export type { ListEnvironmentsOptions } from "./environments.js";
export { EnvironmentsResource } from "./environments.js";
export {
	AgentCoordinatorError,
	BridgeError,
	NotFound,
	RunTimeout,
	SandboxNotConnected,
	Unauthorized,
} from "./errors.js";
export type {
	EventHandler,
	EventType,
	PlatformEvent,
	ReconnectConfig,
} from "./events.js";
export { EventsClient, EventTypes } from "./events.js";
export type { FilePutOptions, FilePutResult } from "./files.js";
export { FilesResource } from "./files.js";
export type {
	CreateGithubRepoInput,
	GithubInstallationSummary,
	GithubRepo,
	GithubStatus,
} from "./github.js";
export { GithubResource } from "./github.js";
export type {
	CreateProviderKeyInput,
	ListModelsResult,
	ListProviderKeysResult,
	ModelDefaults,
	ModelInfo,
	ProviderKeyInfo,
} from "./models.js";
export {
	ModelDefaultsResource,
	ModelsResource,
	ProviderKeysResource,
} from "./models.js";
export { RunsResource } from "./runs.js";
export type {
	ListSecretsOptions,
	SecretScope,
	SecretScopeOptions,
	SecretStatus,
	SetSecretOptions,
} from "./secrets.js";
export { SecretsResource } from "./secrets.js";
export { Session, SessionsResource } from "./sessions.js";
export { eventRowToStreamEvent, eventRowsToStreamEvents } from "./history.js";
export { UsageResource } from "./usage.js";

export type {
	ApproveRunInput,
	CreateSessionInput,
	EnvironmentInput,
	EnvironmentProfile,
	EnvironmentSecretStatus,
	Me,
	EventRow,
	MessageHistory,
	MessageRow,
	PostMessageInput,
	RepoSpec,
	RunApproval,
	RunDecision,
	RunDetail,
	RunEventRow,
	RunRow,
	SandboxEventData,
	SecretSummary,
	SessionRow,
	StreamDoneEvent,
	StreamErrorEvent,
	StreamEvent,
	StreamOptions,
	StreamReasoningEvent,
	StreamStepEvent,
	StreamTokenEvent,
	StreamToolCallEvent,
	UpdateSessionInput,
	UsageByKey,
	UsageByRepo,
	UsageSummary,
	UsageTotals,
	UserProfile,
} from "./types.js";
