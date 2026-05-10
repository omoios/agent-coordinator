import { Outlet } from "@tanstack/react-router";
import { Sidebar } from "../components/Sidebar.js";
import { CommandPalette } from "../components/CommandPalette.js";

export function SessionsLayout() {
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-zinc-950">
      <Sidebar />
      <main className="flex flex-1 flex-col overflow-hidden border-l border-zinc-900">
        <Outlet />
      </main>
      <CommandPalette />
    </div>
  );
}
