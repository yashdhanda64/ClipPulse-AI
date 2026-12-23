import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useSpring,
  useTransform,
} from "framer-motion";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

interface TiltSpotlightCardProps {
  children: ReactNode;
  className?: string;
  spotlightColor?: string;
  maxTilt?: number;
}

/**
 * GPU-friendly 3D perspective tilt + cursor-following radial spotlight glow.
 * Uses Framer Motion values directly (ZERO React re-renders on pointermove).
 * Automatically disabled on touch devices and prefers-reduced-motion.
 */
export function TiltSpotlightCard({
  children,
  className = "",
  spotlightColor = "rgba(134, 87, 255, 0.18)",
  maxTilt = 4,
}: TiltSpotlightCardProps) {
  const [interactive, setInteractive] = useState(false);

  useEffect(() => {
    const canHover = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setInteractive(canHover && !reduce);
  }, []);

  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.5);
  const spotX = useMotionValue(50);
  const spotY = useMotionValue(50);
  const glowOpacity = useMotionValue(0);

  const rotateY = useSpring(useTransform(mouseX, [0, 1], [-maxTilt, maxTilt]), {
    stiffness: 260,
    damping: 26,
  });
  const rotateX = useSpring(useTransform(mouseY, [0, 1], [maxTilt, -maxTilt]), {
    stiffness: 260,
    damping: 26,
  });

  const spotlightBg = useMotionTemplate`radial-gradient(280px circle at ${spotX}% ${spotY}%, ${spotlightColor}, transparent 72%)`;

  const handleMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    mouseX.set(px);
    mouseY.set(py);
    spotX.set(px * 100);
    spotY.set(py * 100);
    glowOpacity.set(1);
  };

  const handleLeave = () => {
    mouseX.set(0.5);
    mouseY.set(0.5);
    glowOpacity.set(0);
  };

  return (
    <motion.div
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={
        interactive
          ? {
              rotateX,
              rotateY,
              transformPerspective: 900,
              transformStyle: "preserve-3d",
            }
          : undefined
      }
      className={`relative will-change-transform ${className}`}
    >
      {interactive && (
        <motion.div
          aria-hidden="true"
          style={{ background: spotlightBg, opacity: glowOpacity }}
          className="pointer-events-none absolute inset-0 z-0 rounded-[inherit] transition-opacity duration-300"
        />
      )}
      <div className="relative z-10 h-full">{children}</div>
    </motion.div>
  );
}
