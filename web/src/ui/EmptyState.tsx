import type { LucideIcon } from "lucide-react";

export function EmptyState({
  icon: Icon,
  text,
}: {
  icon: LucideIcon;
  text: string;
}) {
  return (
    <div
      role="status"
      className="flex min-h-40 flex-col items-center justify-center gap-3 px-4 text-center text-[var(--muted)]"
    >
      <Icon size={24} strokeWidth={1.5} aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
