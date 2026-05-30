import { useCallback, useState } from "react";

export interface InlineAction {
  id: string;
  label: string;
  icon: string;
}

interface InlineActionsProps {
  actions?: InlineAction[];
  onAction?: (id: string) => void;
}

const DEFAULT_ACTIONS: InlineAction[] = [
  { id: "run-code", label: "Run code", icon: "▶" },
  { id: "create-file", label: "Create file", icon: "📄" },
  { id: "search-docs", label: "Search docs", icon: "🔍" },
];

interface ToastEntry {
  id: number;
  text: string;
}

export function InlineActions({
  actions = DEFAULT_ACTIONS,
  onAction,
}: InlineActionsProps) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const handleClick = useCallback(
    (id: string) => {
      const action = actions.find((a) => a.id === id);
      const text = `${action?.label ?? id} triggered`;
      const entry: ToastEntry = { id: Date.now(), text };
      setToasts((prev) => [...prev, entry]);
      onAction?.(id);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== entry.id));
      }, 2000);
    },
    [actions, onAction],
  );

  return (
    <div className="relative flex items-center gap-1.5 px-3 py-1.5">
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          onClick={() => handleClick(action.id)}
          className="inline-flex items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/40 px-2.5 py-1 text-[11px] text-zinc-400 transition-colors hover:border-zinc-700 hover:text-zinc-200"
        >
          <span className="text-[10px]">{action.icon}</span>
          {action.label}
        </button>
      ))}
      {toasts.length > 0 && (
        <div className="absolute bottom-full left-3 mb-1 flex flex-col gap-1">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 text-[10px] text-zinc-300 shadow-lg"
            >
              {t.text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
