// Pure geometry helper for the Home serpentine learning-path trail (Home.tsx).
// Kept out of the component file so it can be unit-tested without React and so
// Home.tsx stays a component-only module (react-refresh / only-export-components).

// How many trail POINTS the accent (completed) polyline should span, given the
// learner's frontier (count of completed lessons in the unit) and the total node
// count. The accent covers the finished run PLUS the segment feeding into the
// active node (index === frontier), so it reaches `frontier + 1` points — clamped
// to the node count and floored at 0. A return < 2 means "draw no accent line"
// (0 completed → nothing to tint; a single point has no segment).
export function trailAccentPointCount(frontier: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(frontier + 1, total));
}
