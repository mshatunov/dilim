// grade.ts — pure answer checking + correct-answer display. Shared by the
// lesson player UI and the tests (single source of truth, no duplication).
import type { Exercise, TypeAnswerExercise } from "./types";
import { canonicalLexeme } from "./types";

export type Answer = string | string[];

// Azerbaijani diacritic folding: ə→e, ı→i, ö→o, ü→u, ş→s, ç→c, ğ→g (+ NFD
// strip of any combining marks). Used for forgiving typed grading — a learner
// who types "men" for "mən" is essentially right, just missed the accent.
export function stripDiacritics(raw: string): string {
  const folded = canonicalLexeme(raw)
    .replace(/ə/g, "e")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ç/g, "c")
    .replace(/ğ/g, "g");
  // NFD-decompose then drop combining marks for any remaining accented chars.
  return folded.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

// Classic Wagner–Fischer edit distance (insert/delete/substitute = 1 each).
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1, // deletion
        curr[j - 1] + 1, // insertion
        prev[j - 1] + cost, // substitution
      );
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

// One letter off is a typo in a long word but another word in a short one: mən / sən, мы / вы.
const TYPO_MIN_LENGTH = 4;

// Forgiving grade for typed-production exercises. Correct when the canonical
// answer matches exactly, OR is within a small edit distance, OR is equal once
// diacritics are folded away. `accentWarning` flags the near-miss cases so the
// UI can nudge "correct — watch the accent" without penalizing the learner.
export function gradeTyped(
  ex: TypeAnswerExercise,
  answer: Answer,
): { correct: boolean; accentWarning: boolean } {
  const raw = Array.isArray(answer) ? answer.join(" ") : answer;
  const guess = canonicalLexeme(raw);
  if (guess.length === 0) return { correct: false, accentWarning: false };

  for (const accepted of ex.accepted) {
    const target = canonicalLexeme(accepted);
    if (guess === target) return { correct: true, accentWarning: false };
  }
  for (const accepted of ex.accepted) {
    const target = canonicalLexeme(accepted);
    const nearMiss =
      stripDiacritics(guess) === stripDiacritics(target) ||
      (target.length >= TYPO_MIN_LENGTH && levenshtein(guess, target) <= 1);
    if (nearMiss) return { correct: true, accentWarning: true };
  }
  return { correct: false, accentWarning: false };
}

export function checkAnswer(ex: Exercise, answer: Answer): boolean {
  switch (ex.type) {
    case "select_image":
      return answer === ex.correctId;
    case "multiple_choice":
      return answer === ex.correct;
    case "listen_choose":
      return answer === ex.correct;
    case "translate": {
      const joined = Array.isArray(answer) ? answer.join(" ") : answer;
      return ex.accepted.includes(canonicalLexeme(joined));
    }
    case "arrange": {
      const arr = Array.isArray(answer) ? answer : [answer];
      if (arr.join(" ") === ex.correctOrder.join(" ")) return true;
      return ex.accepted.includes(canonicalLexeme(arr.join(" ")));
    }
    case "match_pairs": {
      const matched = Array.isArray(answer) ? answer : [answer];
      const expected = new Set(ex.pairs.map((p) => p.id));
      return (
        matched.length === ex.pairs.length &&
        new Set(matched).size === matched.length &&
        matched.every((id) => expected.has(id))
      );
    }
    case "type_answer":
      // Forgiving: near-miss (diacritic/typo) still counts as correct here;
      // the UI calls gradeTyped() directly to surface the accent warning.
      return gradeTyped(ex, answer).correct;
    case "speak": {
      // Speech transcript matches when its canonical form is an accepted phrase.
      const transcript = Array.isArray(answer) ? answer.join(" ") : answer;
      return ex.accepted.includes(canonicalLexeme(transcript));
    }
  }
}

// The "correct answer" string to reveal on a wrong attempt.
export function correctText(ex: Exercise): string {
  switch (ex.type) {
    case "select_image": {
      // Later units (difficulty curve) blank the printed AZ label on choices —
      // emoji+audio only — so the chosen label can be "". Fall back to the AZ
      // prompt so the reveal is never empty (CONTRACT §1 / F7+F8 notes).
      const lbl = ex.choices.find((c) => c.id === ex.correctId)?.label;
      return lbl && lbl.length ? lbl : ex.promptAz;
    }
    case "multiple_choice":
      return ex.correct;
    case "listen_choose":
      return `${ex.correct} — ${ex.gloss}`;
    case "translate":
      return ex.display ?? ex.accepted[0];
    case "arrange":
      return ex.display ?? ex.correctOrder.join(" ");
    case "match_pairs":
      return ex.pairs.map((p) => `${p.az} = ${p.en}`).join(", ");
    case "type_answer":
      return ex.display ?? ex.accepted[0];
    case "speak":
      return ex.display ?? ex.accepted[0];
  }
}

// The "ideal" answer for simulations/tests.
export function idealAnswer(ex: Exercise): Answer {
  switch (ex.type) {
    case "select_image":
      return ex.correctId;
    case "multiple_choice":
      return ex.correct;
    case "listen_choose":
      return ex.correct;
    case "translate":
      return ex.accepted[0].split(" ");
    case "arrange":
      return ex.correctOrder;
    case "match_pairs":
      return ex.pairs.map((p) => p.id);
    case "type_answer":
      return ex.display ?? ex.accepted[0];
    case "speak":
      return ex.display ?? ex.accepted[0];
  }
}
