import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
}: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center ${
        compact ? "px-4 py-8" : "px-6 py-12"
      }`}
    >
      <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl border border-brand-purple/25 bg-gradient-to-br from-brand-purple/20 via-studio-elevated to-brand-cyan/15 text-[#D8CBFF] shadow-card">
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-[14px] font-semibold text-studio-white">{title}</h3>
      <p className="mt-1.5 max-w-sm text-[12.5px] leading-relaxed text-studio-muted">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
