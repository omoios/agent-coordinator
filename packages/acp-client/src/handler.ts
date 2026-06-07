import type {
  Client,
  SessionNotification,
  RequestPermissionRequest,
  RequestPermissionResponse,
  ReadTextFileRequest,
  ReadTextFileResponse,
  WriteTextFileRequest,
  WriteTextFileResponse,
  CreateTerminalRequest,
  CreateTerminalResponse,
  ReleaseTerminalRequest,
  ReleaseTerminalResponse,
  KillTerminalRequest,
  KillTerminalResponse,
} from "@agentclientprotocol/sdk";

export interface HandlerCallbacks {
  onSessionUpdate?: (update: SessionNotification) => void;
  onRequestPermission?: (
    req: RequestPermissionRequest,
  ) => Promise<RequestPermissionResponse> | RequestPermissionResponse;
  onReadTextFile?: (
    req: ReadTextFileRequest,
  ) => Promise<ReadTextFileResponse> | ReadTextFileResponse;
  onWriteTextFile?: (
    req: WriteTextFileRequest,
  ) => Promise<WriteTextFileResponse> | WriteTextFileResponse;
  onCreateTerminal?: (
    req: CreateTerminalRequest,
  ) => Promise<CreateTerminalResponse> | CreateTerminalResponse;
  onReleaseTerminal?: (
    req: ReleaseTerminalRequest,
  ) => Promise<ReleaseTerminalResponse | void>;
  onKillTerminal?: (
    req: KillTerminalRequest,
  ) => Promise<KillTerminalResponse | void>;
}

export function createHandler(callbacks: HandlerCallbacks): Client {
  return {
    sessionUpdate(params: SessionNotification): Promise<void> {
      callbacks.onSessionUpdate?.(params);
      return Promise.resolve();
    },

    requestPermission(
      params: RequestPermissionRequest,
    ): Promise<RequestPermissionResponse> {
      if (callbacks.onRequestPermission) {
        return Promise.resolve(callbacks.onRequestPermission(params));
      }
      return Promise.resolve({ outcome: { outcome: "cancelled" } } as RequestPermissionResponse);
    },

    writeTextFile(params: WriteTextFileRequest): Promise<WriteTextFileResponse> {
      if (callbacks.onWriteTextFile) {
        return Promise.resolve(callbacks.onWriteTextFile(params));
      }
      throw new Error("fs.writeTextFile not supported by this client");
    },

    readTextFile(params: ReadTextFileRequest): Promise<ReadTextFileResponse> {
      if (callbacks.onReadTextFile) {
        return Promise.resolve(callbacks.onReadTextFile(params));
      }
      throw new Error("fs.readTextFile not supported by this client");
    },

    createTerminal(params: CreateTerminalRequest): Promise<CreateTerminalResponse> {
      if (callbacks.onCreateTerminal) {
        return Promise.resolve(callbacks.onCreateTerminal(params));
      }
      throw new Error("terminal/create not supported by this client");
    },

    releaseTerminal(
      params: ReleaseTerminalRequest,
    ): Promise<ReleaseTerminalResponse | void> {
      if (callbacks.onReleaseTerminal) {
        return Promise.resolve(callbacks.onReleaseTerminal(params));
      }
      return Promise.resolve();
    },

    killTerminal(
      params: KillTerminalRequest,
    ): Promise<KillTerminalResponse | void> {
      if (callbacks.onKillTerminal) {
        return Promise.resolve(callbacks.onKillTerminal(params));
      }
      return Promise.resolve();
    },
  } as Client;
}
