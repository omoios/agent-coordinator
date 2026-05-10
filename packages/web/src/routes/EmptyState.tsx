import { Link } from "@tanstack/react-router";

export function EmptyState() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-zinc-400">
      <p className="text-sm">Select a session or start a new one.</p>
      <Link
        to="/new"
        className="rounded bg-accent px-4 py-2 text-sm font-medium text-zinc-950"
      >
        + New session
      </Link>
    </div>
  );
}
