import type { ReactNode } from "react";

type BadgeTone =
  | "violet"
  | "purple"
  | "cyan"
  | "blue"
  | "magenta"
  | "coral"
  | "mint"
  | "gold"
  | "emerald"
  | "amber"
  | "rose"
  | "silver"
  | "neutral"
  | "slate";

interface StatusBadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  pulse?: boolean;
  children: ReactNode;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  violet: "border-[#8657FF]/40 bg-[#8657FF]/[0.18] text-[#DFD1FF]",
  purple: "border-[#8657FF]/40 bg-[#8657FF]/[0.18] text-[#DFD1FF]",
  cyan: "border-[#21D5EA]/40 bg-[#21D5EA]/[0.16] text-[#9DF4FF]",
  blue: "border-[#397BFF]/40 bg-[#397BFF]/[0.18] text-[#B8D2FF]",
  magenta: "border-[#E64EB5]/40 bg-[#E64EB5]/[0.17] text-[#FFA6E3]",
  coral: "border-[#FF718A]/40 bg-[#FF718A]/[0.17] text-[#FFB6C4]",
  mint: "border-[#40D9A0]/40 bg-[#40D9A0]/[0.16] text-[#96F3D0]",
  gold: "border-[#F4BC59]/40 bg-[#F4BC59]/[0.16] text-[#FFE0A0]",
  emerald: "border-[#40D9A0]/40 bg-[#40D9A0]/[0.16] text-[#96F3D0]",
  amber: "border-[#F4BC59]/40 bg-[#F4BC59]/[0.16] text-[#FFE0A0]",
  rose: "border-[#FF718A]/40 bg-[#FF718A]/[0.17] text-[#FFB6C4]",
  silver: "border-white/[0.14] bg-white/[0.07] text-studio-silver",
  neutral: "border-white/[0.12] bg-white/[0.05] text-studio-muted",
  slate: "border-white/[0.12] bg-white/[0.05] text-studio-muted",
};

const DOT_CLASSES: Record<BadgeTone, string> = {
  violet: "bg-[#8657FF]",
  purple: "bg-[#8657FF]",
  cyan: "bg-[#21D5EA]",
  blue: "bg-[#397BFF]",
  magenta: "bg-[#E64EB5]",
  coral: "bg-[#FF718A]",
  mint: "bg-[#40D9A0]",
  gold: "bg-[#F4BC59]",
  emerald: "bg-[#40D9A0]",
  amber: "bg-[#F4BC59]",
  rose: "bg-[#FF718A]",
  silver: "bg-studio-silver",
  neutral: "bg-studio-dim",
  slate: "bg-studio-dim",
};

export function StatusBadge({
  tone = "neutral",
  dot = false,
  pulse = false,
  children,
}: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium tracking-[0.015em] ${TONE_CLASSES[tone]}`}
    >
      {dot && (
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {pulse && (
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${DOT_CLASSES[tone]}`}
            />
          )}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${DOT_CLASSES[tone]}`} />
        </span>
      )}
      {children}
    </span>
  );
}
