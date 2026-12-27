// choice.ts: one-tap answers. Picking an option submits it; a correct one moves on by itself.
import { useEffect, useRef } from "react";
import type { Exercise } from "../domain/types";

export const CHOICE_TYPES = new Set<Exercise["type"]>(["select_image", "multiple_choice", "listen_choose"]);

// Long enough to see the green tile and hear the word. A mistake waits for the learner.
export const AUTO_ADVANCE_MS = 1200;

export function useAutoAdvance(active: boolean, next: () => void): void {
  const latest = useRef(next);
  latest.current = next;
  useEffect(() => {
    if (!active) return;
    const id = setTimeout(() => latest.current(), AUTO_ADVANCE_MS);
    return () => clearTimeout(id);
  }, [active]);
}
