"use client";

/**
 * A short, decorative confetti burst for streak celebrations. Hidden from
 * screen readers (the celebration text says it all) and not drawn at all when
 * the student prefers reduced motion.
 */

import styles from "@/components/Confetti.module.css";
import { usePrefersReducedMotion } from "@/lib/usePrefersReducedMotion";

/** Toy Box tokens: Cobalt, Sunflower, Tomato, Mint and Ink. */
const COLORS = ["#2350FF", "#FFC83D", "#FF5B3A", "#2FCB8A", "#121A33"];
const PIECES = 18;

export function Confetti() {
  const reducedMotion = usePrefersReducedMotion();
  if (reducedMotion) return null;
  return (
    <div aria-hidden="true" data-testid="confetti" className={styles.root}>
      {Array.from({ length: PIECES }, (_, index) => (
        <span
          key={index}
          className={styles.piece}
          style={{
            // Spread evenly with a fixed pattern, so renders are deterministic.
            left: `${((index * 37) % 100) + 0.5}%`,
            background: COLORS[index % COLORS.length],
            animationDelay: `${(index % 6) * 90}ms`,
          }}
        />
      ))}
    </div>
  );
}
