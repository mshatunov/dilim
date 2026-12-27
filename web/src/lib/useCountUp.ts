// useCountUp — animate a HUD stat from its previous value to a new one with a
// short rAF-eased tween, returning the integer to display. Dependency-free.
//
// Behavior contract (mirrors the reduced-motion discipline in effects.ts /
// transitions.ts):
//   - First mount ALWAYS snaps to the initial value (no intro tween — the HUD
//     shouldn't count up from 0 on every page load).
//   - When reduced motion is requested (in-app `prefs.reduceMotion` OR the OS
//     `prefers-reduced-motion: reduce` query), every change snaps instantly.
//   - Otherwise a subsequent value change tweens over ~`duration` ms and lands
//     EXACTLY on the target (final-value convergence — never a rounding drift).
//
// The returned number is display-only; callers keep the real value in their
// aria-label so screen readers announce the final value, not tween frames.
import { useEffect, useRef, useState } from "react";
import { prefs } from "../domain/prefs";

// OS-level reduce-motion request — mirrors effects.ts / transitions.ts.
const osReducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface CountUpOpts {
  /** Tween length in ms (default 500). */
  duration?: number;
  /**
   * Force snap-instantly. When omitted, resolved from `prefs.reduceMotion` OR the
   * OS reduce-motion query. Explicit `true`/`false` lets tests assert both paths
   * deterministically without touching global prefs or matchMedia.
   */
  reduced?: boolean;
}

// easeOutCubic — fast start, gentle settle. Maps [0,1] → [0,1], f(1) === 1.
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/**
 * Returns the value to render as it eases toward `value`. Pure w.r.t. its inputs:
 * given the same `value` sequence and `reduced` flag it always converges on the
 * latest `value`.
 */
export function useCountUp(value: number, opts: CountUpOpts = {}): number {
  const duration = opts.duration ?? 500;
  const [display, setDisplay] = useState(value);
  // Track the value we last animated toward, so a re-render with an unchanged
  // value doesn't restart the tween.
  const fromRef = useRef(value);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    const reduced = opts.reduced ?? (prefs.reduceMotion || osReducedMotion());

    // First mount, reduced motion, or no rAF available (jsdom): snap.
    const canAnimate =
      mountedRef.current &&
      !reduced &&
      typeof requestAnimationFrame === "function";
    mountedRef.current = true;

    if (!canAnimate) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }

    const start = fromRef.current;
    const delta = value - start;
    if (delta === 0) {
      setDisplay(value);
      return;
    }
    fromRef.current = value;

    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      if (p >= 1) {
        setDisplay(value); // land exactly on target
        rafRef.current = null;
        return;
      }
      setDisplay(Math.round(start + delta * easeOut(p)));
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    };
    // `duration`/`opts.reduced` intentionally read fresh each value change; the
    // tween is keyed off `value` so a mid-flight target change restarts cleanly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return display;
}
