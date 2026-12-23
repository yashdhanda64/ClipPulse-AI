import { animate, useMotionValue } from "framer-motion";
import { useEffect, useState } from "react";

interface CountUpNumberProps {
  value: number;
  className?: string;
}

export function CountUpNumber({ value, className = "" }: CountUpNumberProps) {
  const motionValue = useMotionValue(0);
  const [display, setDisplay] = useState(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      setDisplay(value);
      return;
    }

    const controls = animate(motionValue, value, {
      duration: 0.75,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplay(Math.round(latest)),
    });

    return () => controls.stop();
  }, [value, motionValue]);

  return <span className={`tabular-nums ${className}`}>{display.toLocaleString()}</span>;
}
