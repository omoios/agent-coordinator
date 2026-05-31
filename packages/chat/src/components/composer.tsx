import type { ReactNode } from "react";
import { AuiIf, ComposerPrimitive } from "@assistant-ui/react";

export function Composer(): ReactNode {
  return (
    <div className="border-t border-neutral-800 bg-neutral-950 px-4 py-3">
      <div className="mx-auto flex max-w-3xl items-end gap-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 px-3 py-2">
        <ComposerPrimitive.Root className="flex w-full items-end gap-2">
          <ComposerPrimitive.Input
            autoFocus
            placeholder="Send a message…"
            className="max-h-40 min-h-[2.25rem] flex-1 resize-none bg-transparent text-sm text-neutral-100 outline-none placeholder:text-neutral-500"
          />
          <AuiIf condition={({ thread }) => thread.isRunning}>
            <ComposerPrimitive.Cancel asChild>
              <button
                type="button"
                className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs text-neutral-300 transition-colors hover:bg-neutral-800"
              >
                Cancel
              </button>
            </ComposerPrimitive.Cancel>
          </AuiIf>
          <AuiIf condition={({ thread }) => !thread.isRunning}>
            <ComposerPrimitive.Send asChild>
              <button
                type="button"
                className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-neutral-950 transition-opacity disabled:opacity-40"
              >
                Send
              </button>
            </ComposerPrimitive.Send>
          </AuiIf>
        </ComposerPrimitive.Root>
      </div>
    </div>
  );
}
