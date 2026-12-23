import type { LucideIcon } from "lucide-react";
import { ShieldAlert } from "lucide-react";
import { StatusBadge } from "./StatusBadge";

interface ModulePlaceholderProps {
  icon: LucideIcon;
  title: string;
  phase: string;
  description: string;
  policyNote?: string;
  plannedCapabilities: string[];
}

export function ModulePlaceholder({
  icon: Icon,
  title,
  phase,
  description,
  policyNote,
  plannedCapabilities,
}: ModulePlaceholderProps) {
  return (
    <div className="space-y-5">
      <div className="studio-card p-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-charcoal text-violet-accent">
            <Icon className="h-5 w-5" />
          </div>
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-semibold tracking-[-0.02em] text-studio-white">
                {title}
              </h2>
              <StatusBadge tone="violet" dot>
                Pending {phase}
              </StatusBadge>
            </div>
            <p className="max-w-2xl text-[13px] leading-relaxed text-studio-silver">
              {description}
            </p>
            <p className="text-[12px] text-studio-muted">
              This module intentionally displays no simulated results and will connect to live backend services in {phase}.
            </p>
          </div>
        </div>
      </div>

      {policyNote && (
        <div className="flex items-start gap-3 rounded-xl border border-[#DFB86B]/20 bg-[#DFB86B]/[0.05] p-4 text-[12px] leading-relaxed text-[#E9CA89]/90">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DFB86B]" />
          <p>{policyNote}</p>
        </div>
      )}

      <div className="studio-card p-6">
        <h3 className="studio-eyebrow">Planned Capabilities</h3>
        <ul className="mt-4 grid gap-2.5 sm:grid-cols-2">
          {plannedCapabilities.map((item) => (
            <li
              key={item}
              className="flex items-start gap-3 rounded-lg border border-white/[0.055] bg-charcoal p-3.5 text-[13px] text-studio-silver"
            >
              <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-violet-accent/80" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
