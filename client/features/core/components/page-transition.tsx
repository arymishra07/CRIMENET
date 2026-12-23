// @ts-nocheck
"use client";

import React from "react";
import { motion, useReducedMotion } from "motion/react";

export interface PageTransitionProps {
  children: React.ReactNode;
  className?: string;
  duration?: number;
}

/**
 * PageTransition wraps page content with a hardware-accelerated motion container.
 * Enforces a maximum duration of 250ms and strictly respects prefers-reduced-motion.
 */
export function PageTransition({
  children,
  className = "w-full h-full",
  duration = 0.2,
}: PageTransitionProps) {
  const shouldReduceMotion = useReducedMotion();

  // Enforce max 250ms transition budget
  const effectiveDuration = Math.min(Math.max(duration, 0.05), 0.25);

  const variants = {
    initial: shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 6 },
    animate: { opacity: 1, y: 0 },
    exit: shouldReduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: -6 },
  };

  const transitionConfig = shouldReduceMotion
    ? { duration: 0 }
    : { duration: effectiveDuration, ease: [0.22, 1, 0.36, 1] };

  return (
    <motion.div
      data-testid="page-transition"
      initial="initial"
      animate="animate"
      exit="exit"
      variants={variants}
      transition={transitionConfig}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export default PageTransition;
