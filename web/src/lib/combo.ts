// combo.ts — pure correct-streak counter for the in-lesson feedback loop.
//
// A "combo" is the run of consecutive CORRECT answers in the current lesson. It
// ticks up on every correct grade and resets to 0 on any wrong grade. The UI
// (LessonPlayer) surfaces it as a small "🔥 ×N" badge once the run reaches
// COMBO_MIN, so a single correct answer stays quiet and only genuine momentum
// (≥2 in a row) is celebrated.
//
// Kept pure + framework-free so the counting is unit-tested in isolation from
// React state, TTS, hearts, and the SRS tally (mirrors trail.ts / grade.ts).

// Show the combo badge only from this run length up. A lone correct answer
// (combo 1) is not a "streak", so the badge appears at 2-in-a-row.
export const COMBO_MIN = 2;

/**
 * Next combo count given the previous run length and whether the just-graded
 * answer was correct. Correct → +1; wrong → reset to 0. Never negative.
 */
export function nextCombo(prev: number, correct: boolean): number {
  if (!correct) return 0;
  return Math.max(0, prev) + 1;
}

/** Whether a combo of this length should surface the "🔥 ×N" badge. */
export function comboVisible(combo: number): boolean {
  return combo >= COMBO_MIN;
}
