import type { ReactNode } from "react";

/**
 * Labeled form field wrapper — a label with an uppercase caption above its
 * control. Shared by the New Session and Settings forms so the spacing and
 * typography stay consistent.
 */
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-2">
      <span className="text-xs font-medium uppercase tracking-wider text-zinc-400">
        {label}
      </span>
      {children}
    </label>
  );
}
