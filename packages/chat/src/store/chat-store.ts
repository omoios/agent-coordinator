import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ThreadMessage } from "@assistant-ui/react";

export interface ChatStoreState {
  messages: ThreadMessage[];
  activeThreadId: string | null;
  suggestions: string[];
  isRunning: boolean;
  addMessage: (msg: ThreadMessage) => void;
  updateMessage: (id: string, partial: Partial<ThreadMessage>) => void;
  removeMessagesFrom: (index: number) => void;
  resetThread: () => void;
  setRunning: (running: boolean) => void;
  setSuggestions: (suggestions: string[]) => void;
  clearSuggestions: () => void;
}

export const useChatStore = create<ChatStoreState>()(
  persist(
    (set) => ({
      messages: [],
      activeThreadId: null,
      suggestions: [],
      isRunning: false,

      addMessage(msg) {
        set((state) => ({ messages: [...state.messages, msg] }));
      },

      updateMessage(id, partial) {
        set((state) => ({
          messages: state.messages.map((m) =>
            m.id === id ? ({ ...m, ...partial } as ThreadMessage) : m,
          ),
        }));
      },

      removeMessagesFrom(index) {
        set((state) => ({
          messages: state.messages.slice(0, index),
        }));
      },

      resetThread() {
        set({ messages: [], suggestions: [] });
      },

      setRunning(running) {
        set({ isRunning: running });
      },

      setSuggestions(suggestions) {
        set({ suggestions });
      },

      clearSuggestions() {
        set({ suggestions: [] });
      },
    }),
    {
      name: "agent-coordinator-chat",
      version: 1,
      partialize: (state) => {
        const { isRunning: _isRunning, ...persisted } = state;
        return persisted;
      },
    },
  ),
);
