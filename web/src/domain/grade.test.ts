import { describe, it, expect } from "vitest";
import {
  checkAnswer,
  idealAnswer,
  correctText,
  gradeTyped,
  levenshtein,
  stripDiacritics,
} from "./grade";
import type { Exercise } from "./types";
import { course } from "./content";

const typed = (accepted: string[], display?: string) =>
  ({
    id: "test-typed",
    type: "type_answer",
    instruction: "Translate",
    lexemes: [],
    direction: "en2az",
    prompt: "apple",
    audio: null,
    answerLang: "az",
    accepted,
    display,
  }) as Extract<Exercise, { type: "type_answer" }>;

const spoken = (accepted: string[], display?: string) =>
  ({
    id: "test-speak",
    type: "speak",
    instruction: "Say it",
    lexemes: [],
    prompt: "Sağ ol",
    audio: "Sağ ol",
    accepted,
    display,
  }) as Extract<Exercise, { type: "speak" }>;

const mp = {
  id: "test-mp",
  type: "match_pairs",
  instruction: "Match",
  lexemes: [],
  pairs: [
    { id: "p0", az: "Salam", en: "Hello" },
    { id: "p1", az: "Sağ ol", en: "Thank you" },
  ],
} as Extract<Exercise, { type: "match_pairs" }>;

describe("checkAnswer: match_pairs validates pair correctness", () => {
  it("accepts the ideal answer", () => expect(checkAnswer(mp, idealAnswer(mp))).toBe(true));
  it("accepts a scrambled order of valid ids", () => expect(checkAnswer(mp, ["p1", "p0"])).toBe(true));
  it("rejects wrong ids with the right count", () => expect(checkAnswer(mp, ["x", "y"])).toBe(false));
  it("rejects duplicate ids", () => expect(checkAnswer(mp, ["p0", "p0"])).toBe(false));
  it("rejects a partial match", () => expect(checkAnswer(mp, ["p0"])).toBe(false));
  it("rejects mixed valid/invalid", () => expect(checkAnswer(mp, ["p0", "z"])).toBe(false));
});

describe("correctText is never empty for any generated exercise", () => {
  it("all exercises produce a non-empty reveal string", () => {
    const all = course.units.flatMap((u) => u.lessons).flatMap((l) => l.exercises);
    for (const ex of all) expect(correctText(ex).length, ex.id).toBeGreaterThan(0);
  });
});

describe("levenshtein edit distance", () => {
  it("is 0 for identical strings", () => expect(levenshtein("alma", "alma")).toBe(0));
  it("is the length when one side is empty", () => expect(levenshtein("", "alma")).toBe(4));
  it("counts a single substitution", () => expect(levenshtein("alma", "elma")).toBe(1));
  it("counts a single insertion", () => expect(levenshtein("alma", "almaa")).toBe(1));
  it("counts a single deletion", () => expect(levenshtein("alma", "ama")).toBe(1));
  it("counts two edits as 2", () => expect(levenshtein("alma", "olmo")).toBe(2));
});

describe("stripDiacritics folds Azerbaijani accents", () => {
  it("folds ə→e, ı→i", () => expect(stripDiacritics("mən")).toBe("men"));
  it("folds ş/ç/ğ/ö/ü", () => {
    expect(stripDiacritics("Şükür")).toBe("sukur");
    expect(stripDiacritics("çörək")).toBe("corek");
    expect(stripDiacritics("ağ")).toBe("ag");
  });
  it("lowercases and trims like canonicalLexeme", () =>
    expect(stripDiacritics("  SALAM ")).toBe("salam"));
});

describe("gradeTyped: forgiving typed-production grader", () => {
  it("exact canonical match → correct, no accent warning", () => {
    expect(gradeTyped(typed(["alma"]), "alma")).toEqual({ correct: true, accentWarning: false });
  });
  it("ignores case/whitespace on an exact match", () => {
    expect(gradeTyped(typed(["sağ ol"]), "  Sağ   Ol ")).toEqual({
      correct: true,
      accentWarning: false,
    });
  });
  it("accepts a joined word-array answer", () => {
    expect(gradeTyped(typed(["sağ ol"]), ["sağ", "ol"])).toEqual({
      correct: true,
      accentWarning: false,
    });
  });
  it("diacritic near-miss → correct WITH accent warning", () => {
    expect(gradeTyped(typed(["mən"]), "men")).toEqual({ correct: true, accentWarning: true });
  });
  it("Levenshtein≤1 typo → correct WITH accent warning", () => {
    // one substitution: alma vs elma
    expect(gradeTyped(typed(["alma"]), "elma")).toEqual({ correct: true, accentWarning: true });
  });
  it("prefers an exact match over a near-miss across multiple accepted forms", () => {
    expect(gradeTyped(typed(["men", "mən"]), "men")).toEqual({
      correct: true,
      accentWarning: false,
    });
  });
  it("wrong answer → incorrect, no warning", () => {
    expect(gradeTyped(typed(["alma"]), "armud")).toEqual({ correct: false, accentWarning: false });
  });
  it("empty answer → incorrect", () => {
    expect(gradeTyped(typed(["alma"]), "")).toEqual({ correct: false, accentWarning: false });
  });
});

describe("checkAnswer: type_answer is forgiving (true on near-miss)", () => {
  it("true on exact", () => expect(checkAnswer(typed(["alma"]), "alma")).toBe(true));
  it("true on diacritic near-miss", () => expect(checkAnswer(typed(["mən"]), "men")).toBe(true));
  it("true on Levenshtein≤1 typo", () => expect(checkAnswer(typed(["alma"]), "elma")).toBe(true));
  it("false on a genuinely wrong answer", () =>
    expect(checkAnswer(typed(["alma"]), "armud")).toBe(false));
});

describe("checkAnswer: speak matches canonical transcript ∈ accepted", () => {
  it("accepts a transcript in the accepted set", () =>
    expect(checkAnswer(spoken(["sağ ol", "sağol"]), "Sağ ol")).toBe(true));
  it("is case/whitespace insensitive via canonicalLexeme", () =>
    expect(checkAnswer(spoken(["sağ ol"]), "  SAĞ   OL ")).toBe(true));
  it("rejects a transcript not in the accepted set", () =>
    expect(checkAnswer(spoken(["sağ ol"]), "salam")).toBe(false));
});

describe("reveal + ideal answer for the new exercise types", () => {
  it("type_answer correctText prefers display over accepted[0]", () => {
    expect(correctText(typed(["alma"], "Alma"))).toBe("Alma");
    expect(correctText(typed(["alma"]))).toBe("alma");
  });
  it("speak correctText prefers display over accepted[0]", () => {
    expect(correctText(spoken(["sağ ol"], "Sağ ol"))).toBe("Sağ ol");
    expect(correctText(spoken(["sağ ol"]))).toBe("sağ ol");
  });
  it("idealAnswer round-trips through checkAnswer for both new types", () => {
    const t = typed(["alma"], "Alma");
    expect(checkAnswer(t, idealAnswer(t))).toBe(true);
    const s = spoken(["sağ ol"], "Sağ ol");
    expect(checkAnswer(s, idealAnswer(s))).toBe(true);
  });
});
