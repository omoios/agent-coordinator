import type { ReactNode } from "react";

const SUGGESTIONS = [
  "Explain the repository structure",
  "Show me how to run the tests",
  "What does this codebase do?",
] as const;

export function ThreadWelcome(): ReactNode {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center gap-8 px-6 py-24 text-center">
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/10 text-2xl">
          ✦
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-100">
          Start a conversation
        </h1>
        <p className="text-sm text-neutral-400">
          Type a message to begin. The agent is ready.
        </p>
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        {SUGGESTIONS.map((prompt) => (
          <span
            key={prompt}
            className="rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-xs text-neutral-400"
          >
            {prompt}
          </span>
        ))}
      </div>
    </div>
  );
}
