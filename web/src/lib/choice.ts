// choice.ts: one-tap answers. Picking an option submits it; a correct one moves on by itself.
import { useEffect, useRef } from "react";
import type { Exercise } from "../domain/types";

export const CHOICE_TYPES = new Set<Exercise["type"]>(["select_image", "multiple_choice", "listen_choose"]);
// No Check button: the last tap is the answer. Matching ends when every pair is found.
export const ONE_TAP_TYPES = new Set<Exercise["type"]>([...CHOICE_TYPES, "match_pairs"]);

// Just long enough to see the green tile; the word may finish over the next question.
// A mistake waits for the learner.
export const AUTO_ADVANCE_MS = 650;

export function useAutoAdvance(active: boolean, next: () => void): void {
  const latest = useRef(next);
  latest.current = next;
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => latest.current(), AUTO_ADVANCE_MS);
    return () => clearTimeout(id);
  }, [active]);
}
