import type { CSSProperties } from "react";

interface AudioWaveformProps {
  bars?: number;
  height?: number;
  /** True ONLY when real active processing is running; false renders calm idle studio waves. */
  active?: boolean;
  className?: string;
}

const HEIGHT_PROFILE = [
  0.34, 0.62, 0.48, 0.88, 0.58, 0.96, 0.44, 0.78, 0.54, 0.92, 0.4, 0.74, 0.52,
  0.86, 0.46, 0.98, 0.66, 0.4, 0.76, 0.56, 0.88, 0.42, 0.7, 0.48,
];

export function AudioWaveform({
  bars = 20,
  height = 44,
  active = false,
  className = "",
}: AudioWaveformProps) {
  return (
    <div
      aria-hidden="true"
      className={`flex items-end gap-[3.5px] ${className}`}
      style={{ height }}
    >
      {Array.from({ length: bars }).map((_, idx) => {
        const ratio = HEIGHT_PROFILE[idx % HEIGHT_PROFILE.length];
        const barStyle: CSSProperties = {
          height: `${Math.max(18, Math.round(ratio * 100))}%`,
          ["--wave-dur" as string]: active
            ? `${0.95 + (idx % 5) * 0.2}s`
            : `${3.6 + (idx % 4) * 0.6}s`,
          ["--wave-delay" as string]: `${(idx % 7) * 0.14}s`,
        };
        const barGradient =
          idx % 4 === 0
            ? "from-[#8657FF] via-[#397BFF] to-[#21D5EA]"
            : idx % 4 === 1
              ? "from-[#397BFF] via-[#21D5EA] to-[#40D9A0]"
              : idx % 4 === 2
                ? "from-[#E64EB5] via-[#8657FF] to-[#21D5EA]"
                : "from-[#8657FF] via-[#E64EB5] to-[#FF718A]";
        return (
          <span
            key={idx}
            style={barStyle}
            className={`w-[3px] rounded-full bg-gradient-to-t ${barGradient} ${
              active ? "wave-bar" : "wave-bar-idle"
            }`}
          />
        );
      })}
    </div>
  );
}
