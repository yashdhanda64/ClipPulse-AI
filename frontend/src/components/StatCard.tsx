import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import { CountUpNumber } from "./CountUpNumber";
import { STUDIO_EASE } from "./motion";
import { TiltSpotlightCard } from "./TiltSpotlightCard";

interface StatCardProps {
  label: string;
  value: number;
  sublabel: string;
  icon: LucideIcon;
  accent?: "purple" | "cyan" | "blue" | "emerald" | "rose" | "violet" | "silver";
  loading?: boolean;
  footnote?: string;
}

const ACCENT_MAP: Record<
  NonNullable<StatCardProps["accent"]>,
  {
    ambient: string;
    borderHover: string;
    topBar: string;
    iconBg: string;
    iconColor: string;
    barColor: string;
    dotColor: string;
  }
> = {
  purple: {
    ambient: "from-[#8657FF]/30 via-[#E64EB5]/12 to-transparent",
    borderHover: "hover:border-[#8657FF]/55",
    topBar: "from-[#8657FF] via-[#A884FF] to-[#E64EB5]",
    iconBg: "from-[#8657FF]/35 to-[#E64EB5]/20 border-[#8657FF]/45 shadow-[0_0_20px_-6px_rgba(134,87,255,0.6)]",
    iconColor: "text-[#E7DCFF]",
    barColor: "bg-gradient-to-r from-[#8657FF] to-[#E64EB5]",
    dotColor: "bg-[#8657FF]",
  },
  violet: {
    ambient: "from-[#8657FF]/30 via-[#E64EB5]/12 to-transparent",
    borderHover: "hover:border-[#8657FF]/55",
    topBar: "from-[#8657FF] via-[#A884FF] to-[#E64EB5]",
    iconBg: "from-[#8657FF]/35 to-[#E64EB5]/20 border-[#8657FF]/45 shadow-[0_0_20px_-6px_rgba(134,87,255,0.6)]",
    iconColor: "text-[#E7DCFF]",
    barColor: "bg-gradient-to-r from-[#8657FF] to-[#E64EB5]",
    dotColor: "bg-[#8657FF]",
  },
  cyan: {
    ambient: "from-[#21D5EA]/28 via-[#397BFF]/12 to-transparent",
    borderHover: "hover:border-[#21D5EA]/55",
    topBar: "from-[#397BFF] to-[#21D5EA]",
    iconBg: "from-[#21D5EA]/32 to-[#397BFF]/20 border-[#21D5EA]/45 shadow-[0_0_20px_-6px_rgba(33,213,234,0.58)]",
    iconColor: "text-[#A7F6FF]",
    barColor: "bg-gradient-to-r from-[#397BFF] to-[#21D5EA]",
    dotColor: "bg-[#21D5EA]",
  },
  blue: {
    ambient: "from-[#397BFF]/30 via-[#21D5EA]/12 to-transparent",
    borderHover: "hover:border-[#397BFF]/55",
    topBar: "from-[#397BFF] to-[#21D5EA]",
    iconBg: "from-[#397BFF]/35 to-[#21D5EA]/20 border-[#397BFF]/45 shadow-[0_0_20px_-6px_rgba(57,123,255,0.6)]",
    iconColor: "text-[#BBD3FF]",
    barColor: "bg-gradient-to-r from-[#397BFF] to-[#21D5EA]",
    dotColor: "bg-[#397BFF]",
  },
  silver: {
    ambient: "from-[#21D5EA]/26 via-[#397BFF]/10 to-transparent",
    borderHover: "hover:border-[#21D5EA]/50",
    topBar: "from-[#397BFF] to-[#21D5EA]",
    iconBg: "from-[#21D5EA]/28 to-[#397BFF]/18 border-[#21D5EA]/40",
    iconColor: "text-[#A7F6FF]",
    barColor: "bg-gradient-to-r from-[#397BFF] to-[#21D5EA]",
    dotColor: "bg-[#21D5EA]",
  },
  emerald: {
    ambient: "from-[#40D9A0]/28 via-[#21D5EA]/10 to-transparent",
    borderHover: "hover:border-[#40D9A0]/55",
    topBar: "from-[#40D9A0] to-[#21D5EA]",
    iconBg: "from-[#40D9A0]/32 to-[#21D5EA]/18 border-[#40D9A0]/45 shadow-[0_0_20px_-6px_rgba(64,217,160,0.58)]",
    iconColor: "text-[#A2F8D7]",
    barColor: "bg-gradient-to-r from-[#40D9A0] to-[#21D5EA]",
    dotColor: "bg-[#40D9A0]",
  },
  rose: {
    ambient: "from-[#FF718A]/28 via-[#E64EB5]/12 to-transparent",
    borderHover: "hover:border-[#FF718A]/55",
    topBar: "from-[#FF718A] to-[#E64EB5]",
    iconBg: "from-[#FF718A]/32 to-[#E64EB5]/18 border-[#FF718A]/45 shadow-[0_0_20px_-6px_rgba(255,113,138,0.58)]",
    iconColor: "text-[#FFC1CD]",
    barColor: "bg-gradient-to-r from-[#FF718A] to-[#E64EB5]",
    dotColor: "bg-[#FF718A]",
  },
};

export function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  accent = "purple",
  loading = false,
  footnote,
}: StatCardProps) {
  const styles = ACCENT_MAP[accent];

  const spotlightColor =
    accent === "blue"
      ? "rgba(57, 123, 255, 0.22)"
      : accent === "cyan" || accent === "silver"
        ? "rgba(33, 213, 234, 0.22)"
        : accent === "emerald"
          ? "rgba(64, 217, 160, 0.2)"
          : accent === "rose"
            ? "rgba(255, 113, 138, 0.2)"
            : "rgba(134, 87, 255, 0.22)";

  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 12 },
        show: { opacity: 1, y: 0, transition: { duration: 0.34, ease: STUDIO_EASE } },
      }}
    >
      <TiltSpotlightCard
        maxTilt={3.5}
        spotlightColor={spotlightColor}
        className={`studio-card group overflow-hidden p-5 ${styles.borderHover} hover:shadow-[0_1px_0_0_rgba(255,255,255,0.12)_inset,0_24px_52px_-20px_rgba(4,6,18,0.92)]`}
      >
      {/* Crisp colorful top accent stripe */}
      <span className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${styles.topBar} opacity-80`} />

      {/* Vibrant corner ambient wash */}
      <div
        className={`pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-gradient-to-br ${styles.ambient} opacity-85 blur-2xl transition-opacity duration-300 group-hover:opacity-100`}
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="studio-eyebrow">{label}</span>
          <div className="mt-3.5">
            {loading ? (
              <div className="h-9 w-16 animate-pulse rounded-lg bg-white/[0.07]" />
            ) : (
              <p className="text-[36px] font-bold leading-none tracking-[-0.035em] text-studio-white">
                <CountUpNumber value={value} />
              </p>
            )}
          </div>
          <p className="mt-2.5 text-[12px] text-studio-muted">{sublabel}</p>
        </div>

        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border bg-gradient-to-br transition-transform duration-300 group-hover:scale-105 ${styles.iconBg}`}
        >
          <Icon className={`h-[18px] w-[18px] ${styles.iconColor}`} strokeWidth={1.9} />
        </div>
      </div>

      <div className="relative mt-5 flex items-center justify-between gap-3 border-t border-white/[0.055] pt-3">
        <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/[0.06]">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: value > 0 ? "100%" : "0%" }}
            transition={{ duration: 0.75, ease: STUDIO_EASE }}
            className={`h-full rounded-full ${styles.barColor}`}
          />
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-studio-dim">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              value > 0 ? styles.dotColor : "bg-white/15"
            }`}
          />
          {footnote ?? (value > 0 ? "Recorded" : "None yet")}
        </span>
      </div>
      </TiltSpotlightCard>
    </motion.div>
  );
}
