// transitions.ts — native View Transitions helper for route changes.
//
// `withTransition(fn)` wraps a synchronous state update in
// `document.startViewTransition(fn)` so the browser cross-fades the old and new
// route (see the WF1 CSS in index.css). It degrades to a plain `fn()` call when:
//   - there is no `document` (SSR / jsdom test env), or
//   - the View Transitions API isn't supported, or
//   - the user asked for reduced motion (in-app `prefs.reduceMotion` OR the OS
//     `prefers-reduced-motion: reduce` media query).
// In every fallback the update is applied identically to today (synchronously),
// so focus management and lazy Suspense behave exactly as before.
import { prefs } from "../domain/prefs";

// OS-level reduce-motion request — mirrors effects.ts `osReducedMotion()`.
const osReducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function motionAllowed(): boolean {
  return !prefs.reduceMotion && !osReducedMotion();
}

/**
 * Run a state-mutating callback inside a native View Transition when possible.
 * Always calls `fn` exactly once (synchronously in the fallback path, and inside
 * the transition's DOM-update callback otherwise), so callers get identical
 * behavior regardless of browser support or motion preference.
 */
export function withTransition(fn: () => void): void {
  if (
    typeof document === "undefined" ||
    typeof document.startViewTransition !== "function" ||
    !motionAllowed()
  ) {
    fn();
    return;
  }
  document.startViewTransition(fn);
}
