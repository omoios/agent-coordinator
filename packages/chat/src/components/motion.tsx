// Re-exports from motion/react + convenience wrappers.
//
// Import from here instead of "motion/react" directly so the MotionConfig
// in layout.tsx (reduced-motion = "user") applies everywhere automatically.
//
// Usage:
//   import { Stagger, StaggerItem } from "@/components/motion";
//   import { AnimatePresence, motion } from "@/components/motion";
//   import { staggerItem } from "@/lib/motion";
export {
  AnimatePresence,
  MotionConfig,
  motion,
} from "motion/react";

import { type ReactNode, Children, type ReactElement } from "react";
import { motion } from "motion/react";
import { durSlow, easeOut } from "../lib/motion.js";
import { cn } from "../lib/utils.js";

// ── Stagger container ──────────────────────────────────────────────────────

interface StaggerProps {
  children: ReactNode;
  className?: string;
  /** Per-child delay. Default 50ms. */
  staggerDelay?: number;
}

export function Stagger({ children, className, staggerDelay = 0.05 }: StaggerProps) {
  return (
    <motion.div
      initial="hidden"
      animate="show"
      variants={{
        hidden: {},
        show: {
          transition: {
            staggerChildren: staggerDelay,
          },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

// ── Stagger item ───────────────────────────────────────────────────────────

interface StaggerItemProps {
  children: ReactNode;
  className?: string;
}

export function StaggerItem({ children, className }: StaggerItemProps) {
  return (
    <motion.div
      variants={{
        hidden: { opacity: 0, y: 8 },
        show: {
          opacity: 1,
          y: 0,
          transition: { duration: durSlow, ease: easeOut },
        },
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
