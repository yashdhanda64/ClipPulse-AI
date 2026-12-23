import type { CSSProperties } from "react";

interface AmbientParticlesProps {
  count?: number;
  className?: string;
}

const PARTICLE_PRESETS = [
  { x: 8, y: 18, size: 3, color: "#8657FF", dur: 14, delay: 0 },
  { x: 22, y: 74, size: 2.5, color: "#21D5EA", dur: 18, delay: 1.5 },
  { x: 34, y: 28, size: 2, color: "#E64EB5", dur: 16, delay: 3 },
  { x: 48, y: 62, size: 3, color: "#397BFF", dur: 20, delay: 0.8 },
  { x: 61, y: 16, size: 2.5, color: "#40D9A0", dur: 15, delay: 2.2 },
  { x: 74, y: 44, size: 3, color: "#21D5EA", dur: 19, delay: 4 },
  { x: 86, y: 22, size: 2, color: "#E64EB5", dur: 17, delay: 1.2 },
  { x: 92, y: 78, size: 3, color: "#8657FF", dur: 21, delay: 2.8 },
  { x: 14, y: 48, size: 2, color: "#F4BC59", dur: 22, delay: 3.6 },
  { x: 68, y: 84, size: 2.5, color: "#397BFF", dur: 16, delay: 0.4 },
  { x: 42, y: 8, size: 2.5, color: "#8657FF", dur: 17, delay: 5 },
  { x: 80, y: 60, size: 2, color: "#40D9A0", dur: 15, delay: 2.1 },
  { x: 28, y: 90, size: 2, color: "#FF718A", dur: 18, delay: 4.5 },
  { x: 56, y: 38, size: 2, color: "#21D5EA", dur: 20, delay: 1.8 },
];

/**
 * Pure-CSS GPU-composited floating ambient micro-particles.
 * Zero JavaScript requestAnimationFrame loops; respects prefers-reduced-motion
 * and automatically pauses when document is hidden (.motion-paused).
 */
export function AmbientParticles({ count = 14, className = "" }: AmbientParticlesProps) {
  const items = PARTICLE_PRESETS.slice(0, Math.min(count, PARTICLE_PRESETS.length));

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}
    >
      {items.map((p, idx) => {
        const style: CSSProperties = {
          left: `${p.x}%`,
          top: `${p.y}%`,
          width: `${p.size}px`,
          height: `${p.size}px`,
          backgroundColor: p.color,
          boxShadow: `0 0 ${p.size * 4}px ${p.color}`,
          animationDuration: `${p.dur}s`,
          animationDelay: `-${p.delay}s`,
        };
        return (
          <span
            key={idx}
            style={style}
            className="ambient-particle absolute rounded-full opacity-55"
          />
        );
      })}
    </div>
  );
}
