import { useState } from "react";

export interface QuestionOption {
  label: string;
  description?: string;
  recommended?: boolean;
}

export interface QuestionCardProps {
  question: string;
  options: QuestionOption[];
  multiple?: boolean;
  onsubmit?: (selected: string[]) => void;
}

export function QuestionCard({
  question,
  options,
  multiple = false,
  onsubmit,
}: QuestionCardProps) {
  const [selected, setSelected] = useState<string[]>([]);

  function toggle(label: string) {
    if (multiple) {
      setSelected((prev) =>
        prev.includes(label) ? prev.filter((l) => l !== label) : [...prev, label],
      );
    } else {
      setSelected([label]);
    }
  }

  function handleSubmit() {
    if (onsubmit && selected.length > 0) {
      onsubmit(selected);
    }
  }

  return (
    <div className="surface my-1.5 overflow-hidden">
      <div className="border-b border-border/60 px-3 py-2.5">
        <p className="text-sm font-medium text-foreground">{question}</p>
      </div>
      <div className="space-y-1 px-3 py-2">
        {options.map((opt) => {
          const isSelected = selected.includes(opt.label);
          return (
            <label
              key={opt.label}
              className={`flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-2 transition-colors ${
                isSelected
                  ? "bg-primary/10 border border-primary/30"
                  : "border border-transparent hover:bg-muted/60"
              }`}
            >
              <input
                type={multiple ? "checkbox" : "radio"}
                name="question-option"
                value={opt.label}
                checked={isSelected}
                onChange={() => toggle(opt.label)}
                className="mt-0.5 accent-primary"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {opt.label}
                  </span>
                  {opt.recommended && (
                    <span
                      className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-primary border border-primary/30"
                      data-testid="recommended-badge"
                    >
                      Recommended
                    </span>
                  )}
                </div>
                {opt.description && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {opt.description}
                  </p>
                )}
              </div>
            </label>
          );
        })}
      </div>
      <div className="border-t border-border/60 px-3 py-2">
        <button
          type="button"
          onClick={handleSubmit}
          disabled={selected.length === 0}
          className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Submit
        </button>
      </div>
    </div>
  );
}
