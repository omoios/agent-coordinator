import { useMemo, type ReactNode } from "react";
import { useComposerRuntime } from "@assistant-ui/react";

const PROMPT_POOL = [
  "Explain the repository structure",
  "Show me how to run the tests",
  "What does this codebase do?",
  "Read the main entry file and explain it",
  "Find all error handling patterns in the codebase",
  "Show me the tool calling implementation",
  "What skills are available? Load one",
  "Search for authentication patterns",
  "Run the build and fix any errors",
  "Review the security of the API endpoints",
  "Deploy to production with a summary",
  "Create a new component with tests",
  "Show me the database schema",
  "What MCP servers are configured?",
] as const;

export function ThreadWelcome(): ReactNode {
  const runtime = useComposerRuntime();

  const suggestions = useMemo(() => {
    const pool = [...PROMPT_POOL];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, 3);
  }, []);

  function handleChipClick(prompt: string) {
    if (!runtime) {
      console.warn("[ThreadWelcome] No composer runtime available — chip click ignored.");
      return;
    }
    runtime.setText(prompt);
    runtime.send();
  }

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
        {suggestions.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => handleChipClick(prompt)}
            className="cursor-pointer rounded-full border border-neutral-700 bg-neutral-900 px-4 py-2 text-xs text-neutral-400 transition-colors hover:border-accent hover:text-neutral-200 focus:outline-none focus:ring-2 focus:ring-accent/50"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
}
