import { useMemo, useState } from "react";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
import { createAdapter } from "@agent-coordinator/assistant-adapter";
import { useClient } from "../hooks/useClient.js";
import { useSession } from "../hooks/useSession.js";
import { useAppStore } from "../store.js";
import { MessageRenderer } from "./MessageRenderer.js";
import { FileDropZone, type UploadedFile } from "./FileDropZone.js";

export function ChatScreen({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const repo = useAppStore((s) => s.repo);
  const branch = useAppStore((s) => s.branch);
  const model = useAppStore((s) => s.model);

  if (!client) {
    return (
      <div className="flex h-full items-center justify-center text-zinc-500">
        Missing api-key — go to settings.
      </div>
    );
  }

  return (
    <ChatScreenInner
      client={client}
      sessionId={sessionId}
      repo={repo}
      branch={branch}
      model={model}
    />
  );
}

function ChatScreenInner({
  client,
  sessionId,
  repo,
  branch,
  model,
}: {
  client: ReturnType<typeof useClient> & object;
  sessionId: string;
  repo: string;
  branch: string;
  model: string;
}) {
  const adapter = useMemo<ChatModelAdapter>(
    () =>
      createAdapter(client, {
        sessionId,
        repo,
        branch,
        model,
      }) as ChatModelAdapter,
    [client, sessionId, repo, branch, model],
  );
  const runtime = useLocalRuntime(adapter);
  const [uploads, setUploads] = useState<UploadedFile[]>([]);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <FileDropZone
        sessionId={sessionId}
        onUploaded={(f) => setUploads((u) => [...u, f])}
      >
        <ThreadPrimitive.Root className="flex h-full flex-col">
          <ThreadHeader sessionId={sessionId} repo={repo} model={model} />
          <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto">
            <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-6">
              <ThreadPrimitive.Empty>
                <p className="mt-12 text-center text-sm text-zinc-500">
                  Send a message to begin. Drop files anywhere to upload to{" "}
                  <code className="text-zinc-400">/workspace/</code>.
                </p>
              </ThreadPrimitive.Empty>
              <ThreadPrimitive.Messages
                components={{
                  UserMessage: UserBubble,
                  AssistantMessage: AssistantBubble,
                }}
              />
            </div>
          </ThreadPrimitive.Viewport>
          {uploads.length > 0 && (
            <UploadStrip
              uploads={uploads}
              onClear={() => setUploads([])}
            />
          )}
          <Composer />
        </ThreadPrimitive.Root>
      </FileDropZone>
    </AssistantRuntimeProvider>
  );
}

function UploadStrip({
  uploads,
  onClear,
}: {
  uploads: UploadedFile[];
  onClear: () => void;
}) {
  return (
    <div className="border-t border-zinc-900 bg-zinc-950 px-6 py-2">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
        {uploads.map((f) => (
          <span
            key={f.path}
            className={`rounded border px-2 py-1 text-[11px] font-mono ${
              f.success
                ? "border-emerald-900 bg-emerald-950/40 text-emerald-300"
                : "border-red-900 bg-red-950/40 text-red-300"
            }`}
            title={f.error ?? `${f.bytes ?? 0}B`}
          >
            📎 {f.path}
            {f.success ? "" : ` — ${f.error ?? "failed"}`}
          </span>
        ))}
        <button
          onClick={onClear}
          className="ml-auto text-[10px] text-zinc-500 hover:text-zinc-300"
        >
          clear
        </button>
      </div>
    </div>
  );
}

function ThreadHeader({
  sessionId,
  repo,
  model,
}: {
  sessionId: string;
  repo: string;
  model: string;
}) {
  const row = useSession(sessionId);
  const shortModel = model.split("/").slice(-1)[0];
  const status = row?.status ?? "…";
  const title = row?.title;
  const statusColor =
    status === "active"
      ? "bg-emerald-500"
      : status === "spawning" || status === "starting"
        ? "bg-amber-400 animate-pulse"
        : status === "failed" || status === "error"
          ? "bg-red-500"
          : "bg-zinc-600";
  return (
    <header className="flex items-center justify-between border-b border-zinc-900 px-6 py-3 text-xs">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className={`inline-block h-2 w-2 shrink-0 rounded-full ${statusColor}`}
          title={`status: ${status}`}
        />
        {title && (
          <span className="truncate text-sm font-medium text-zinc-100">
            {title}
          </span>
        )}
        <span className="font-mono text-zinc-500">{sessionId.slice(0, 8)}</span>
        <span className="text-zinc-600">·</span>
        <span className="text-zinc-300">{repo}</span>
      </div>
      <span className="font-mono text-zinc-500">{shortModel}</span>
    </header>
  );
}

function UserBubble() {
  return (
    <div className="ml-auto max-w-[80%] rounded-2xl bg-accent-soft px-4 py-2.5 text-sm text-zinc-100">
      <MessagePrimitive.Root>
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }: { text: string }) => (
              <p className="whitespace-pre-wrap">{text}</p>
            ),
          }}
        />
      </MessagePrimitive.Root>
    </div>
  );
}

function AssistantBubble() {
  return (
    <div className="mr-auto max-w-[80%] text-sm text-zinc-100">
      <MessagePrimitive.Root>
        <MessageRenderer />
      </MessagePrimitive.Root>
    </div>
  );
}

function Composer() {
  return (
    <div className="border-t border-zinc-900 bg-zinc-950 px-6 py-3">
      <div className="mx-auto flex max-w-3xl items-end gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 px-3 py-2">
        <ComposerPrimitive.Root className="flex w-full items-end gap-2">
          <ComposerPrimitive.Input
            autoFocus
            placeholder="Send a message…  (⌘↩ to send, esc to cancel)"
            className="min-h-[2.25rem] max-h-40 flex-1 resize-none bg-transparent text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
          />
          <ThreadPrimitive.If running>
            <ComposerPrimitive.Cancel asChild>
              <button
                className="rounded-lg border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800"
                title="Cancel (Esc)"
              >
                Cancel
              </button>
            </ComposerPrimitive.Cancel>
          </ThreadPrimitive.If>
          <ThreadPrimitive.If running={false}>
            <ComposerPrimitive.Send asChild>
              <button
                className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-zinc-950 disabled:opacity-50"
              >
                Send
              </button>
            </ComposerPrimitive.Send>
          </ThreadPrimitive.If>
        </ComposerPrimitive.Root>
      </div>
    </div>
  );
}
