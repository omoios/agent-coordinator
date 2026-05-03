import React, { useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, useApp } from "ink";
import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  useAui,
  useAuiState,
  ThreadPrimitive,
  ComposerPrimitive,
} from "@assistant-ui/react-ink";
import { MarkdownText } from "@assistant-ui/react-ink-markdown";
import { createAdapter } from "./adapter.js";
import type { Client, Config } from "./api.js";

interface Props {
  client: Client;
  cfg: Config;
  /** If set, the prompt is auto-submitted at mount and the app exits when the agent finishes. */
  oneShotPrompt?: string;
  /** Reuse an existing agent-coordinator session id. */
  reuseSessionId?: string;
}

export function Chat({ client, cfg, oneShotPrompt, reuseSessionId }: Props) {
  const [activeSessionId, setActiveSessionId] = useState<string | undefined>(
    reuseSessionId,
  );

  const adapter = useMemo(
    () =>
      createAdapter(client, {
        cfg,
        sessionId: reuseSessionId,
        title: oneShotPrompt
          ? `agentctl: ${oneShotPrompt.slice(0, 40)}`
          : "agentctl chat",
        onSessionReady: (id) => setActiveSessionId(id),
      }),
    [client, cfg, reuseSessionId, oneShotPrompt],
  );
  const runtime = useLocalRuntime(adapter);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ChatBody
        cfg={cfg}
        oneShotPrompt={oneShotPrompt}
        activeSessionId={activeSessionId}
      />
    </AssistantRuntimeProvider>
  );
}

function ChatBody({
  cfg,
  oneShotPrompt,
  activeSessionId,
}: {
  cfg: Config;
  oneShotPrompt?: string;
  activeSessionId?: string;
}) {
  const { exit } = useApp();
  const aui = useAui();
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const submittedRef = useRef(false);
  const sawRunningRef = useRef(false);

  // Auto-submit the one-shot prompt once the runtime is ready.
  useEffect(() => {
    if (!oneShotPrompt || submittedRef.current) return;
    submittedRef.current = true;
    aui.thread().append({
      role: "user",
      content: [{ type: "text", text: oneShotPrompt }],
    });
  }, [aui, oneShotPrompt]);

  // In one-shot mode, exit cleanly after the run finishes.
  useEffect(() => {
    if (!oneShotPrompt) return;
    if (isRunning) sawRunningRef.current = true;
    if (sawRunningRef.current && !isRunning) {
      const t = setTimeout(() => exit(), 100);
      return () => clearTimeout(t);
    }
  }, [isRunning, oneShotPrompt, exit]);

  const modelLabel = cfg.model.split("/").pop() ?? cfg.model;

  return (
    <Box flexDirection="column" padding={1}>
      <Text bold color="cyan">
        agentctl{oneShotPrompt ? "" : " · chat"}
      </Text>
      <Text dimColor>
        {modelLabel} · {cfg.repo}
        {activeSessionId ? `  · session ${activeSessionId.slice(0, 8)}…` : ""}
      </Text>

      <Box marginTop={1} flexDirection="column">
        <ThreadPrimitive.Root>
          <ThreadPrimitive.Empty>
            {!oneShotPrompt && (
              <Text dimColor>Type a message and press Enter. Ctrl-C to quit.</Text>
            )}
          </ThreadPrimitive.Empty>

          <ThreadPrimitive.Messages>{() => <MessageRow />}</ThreadPrimitive.Messages>

          <RunningIndicator />

          {!oneShotPrompt && (
            <Box
              marginTop={1}
              borderStyle="round"
              borderColor="gray"
              paddingX={1}
            >
              <Text color="gray">{"› "}</Text>
              <ComposerPrimitive.Input
                submitOnEnter
                placeholder="Ask…"
                autoFocus
              />
            </Box>
          )}
        </ThreadPrimitive.Root>
      </Box>
    </Box>
  );
}

function MessageRow() {
  const message = useAuiState((s) => s.message);
  if (!message) return null;

  const parts = message.content as readonly { type?: string; text?: string }[];
  const text = parts
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text!)
    .join("");
  const reasoning = parts
    .filter((p) => p.type === "reasoning" && typeof p.text === "string")
    .map((p) => p.text!)
    .join("");

  if (message.role === "user") {
    return (
      <Box marginBottom={1}>
        <Text bold color="green">
          you ▸{" "}
        </Text>
        <Text wrap="wrap">{text}</Text>
      </Box>
    );
  }

  // Reasoning renders as a single dim line that updates as tokens arrive.
  // Trimmed to the most recent ~120 chars so it never smears past one row.
  const reasoningTail = reasoning ? lastLine(reasoning, 120) : "";

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold color="blue">
        agent ▸
      </Text>
      {reasoningTail ? (
        <Text dimColor wrap="truncate-end">
          {`thinking · ${reasoningTail}`}
        </Text>
      ) : null}
      {text ? <MarkdownText text={text} /> : null}
    </Box>
  );
}

function lastLine(text: string, maxChars: number): string {
  // Take whatever's after the last newline, then cap to maxChars.
  const tail = text.split(/\r?\n/).filter(Boolean).pop() ?? "";
  return tail.length > maxChars ? tail.slice(-maxChars) : tail;
}

function RunningIndicator() {
  const isRunning = useAuiState((s) => s.thread.isRunning);
  if (!isRunning) return null;
  return (
    <Box marginBottom={1}>
      <Text color="yellow">… thinking</Text>
    </Box>
  );
}
