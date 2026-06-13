import { useEffect, useMemo } from "react";
import { Check, ChevronDown, MessageSquare, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useChatStore } from "@/store/chat-store";
import { useSessionsStore } from "@/store/sessions-store";

/**
 * Session picker shown in the chat header (real mode). Lets the user switch to a
 * different control-plane session or start a fresh one.
 *
 * Switching is a full-page navigation to `/?sessionId=<id>` on purpose: that
 * re-runs the chat page's pickup effect (ensureSession → setChatMode → history
 * rehydration + WS reconnect), so the picked session's prior conversation loads
 * and the old thread is wiped — no cross-session bleed, no bespoke teardown.
 */
export function SessionSwitcher() {
  const sessions = useSessionsStore((s) => s.sessions);
  const fetchSessions = useSessionsStore((s) => s.fetchSessions);
  const loading = useSessionsStore((s) => s.loading);
  const activeThreadId = useChatStore((s) => s.activeThreadId);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  const sorted = useMemo(
    () =>
      [...sessions].sort(
        (a, b) =>
          new Date(b.updatedAt ?? b.createdAt).getTime() -
          new Date(a.updatedAt ?? a.createdAt).getTime(),
      ),
    [sessions],
  );

  const active = sorted.find((s) => s.id === activeThreadId);
  const label = active?.title?.trim() || "Chat";

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        // Refresh on open so a session started elsewhere shows up immediately.
        if (open) void fetchSessions();
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-[16rem] gap-2">
          <MessageSquare className="size-4 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronDown className="size-4 shrink-0 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuItem
          onSelect={() => {
            window.location.href = "/start";
          }}
        >
          <Plus className="size-4" />
          New chat
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Recent sessions
        </DropdownMenuLabel>
        {sorted.length === 0 ? (
          <div className="px-2 py-1.5 text-sm text-muted-foreground">
            {loading ? "Loading…" : "No sessions yet"}
          </div>
        ) : (
          sorted.slice(0, 12).map((session) => (
            <DropdownMenuItem
              key={session.id}
              className="gap-2"
              onSelect={() => {
                if (session.id === activeThreadId) return;
                window.location.href = `/?sessionId=${session.id}`;
              }}
            >
              <Check
                className={`size-4 shrink-0 ${
                  session.id === activeThreadId ? "opacity-100" : "opacity-0"
                }`}
              />
              <span className="flex-1 truncate">
                {session.title?.trim() || "Untitled session"}
              </span>
              <span className="shrink-0 text-xs capitalize text-muted-foreground">
                {session.status}
              </span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
