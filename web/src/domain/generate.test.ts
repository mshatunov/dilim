// generate.test.ts — invariants over the real EN and RU courses + the seeded RNG
// and the new exercise variety. The course builder is the most logic-dense pure
// module (seeded RNG, distractor selection, SRS lexeme derivation, difficulty
// curve, cross-unit interleaving); this pins the properties that silently break
// if a generator branch regresses (report 06: "generate.ts has no dedicated test").
import { describe, it, expect } from "vitest";
import { getCourse, UNITS } from "./content";
import { canonicalLexeme } from "./types";
import type { Course, Exercise } from "./types";
import type { FromLang } from "./i18n";
import { acceptedGlosses, buildCourse, makeRng, shuffle, hashSeed } from "./generate";
import { checkAnswer, idealAnswer } from "./grade";

const LANGS = ["en", "ru"] as const;

// The same meta getCourse() uses, so a direct buildCourse() reproduces it.
const META = {
  id: "az-en",
  fromLang: "en" as FromLang,
  learnLang: "az" as const,
  learnLangName: "Azerbaijani",
  ttsLang: "az-AZ",
  ttsFallbacks: ["tr-TR", "tr"],
};

const allExercises = (c: Course): Exercise[] =>
  c.units.flatMap((u) => u.lessons).flatMap((l) => l.exercises);

// ---- seeded RNG ----
describe("makeRng (exact Math.imul LCG)", () => {
  it("is deterministic for a given seed", () => {
    const a = makeRng(42);
    const b = makeRng(42);
    const seqA = Array.from({ length: 20 }, () => a());
    const seqB = Array.from({ length: 20 }, () => b());
    expect(seqA).toEqual(seqB);
  });

  it("stays in [0,1) and uses exact 32-bit arithmetic (no float64 overflow)", () => {
    const rng = makeRng(123456789);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    // Reproduce the recurrence with the exact integer math and confirm the
    // float path matches — guards against the old `s * 1103515245` overflow.
    let s = 777 >>> 0;
    const ref = makeRng(777);
    for (let i = 0; i < 50; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      expect(ref()).toBe(s / 0x100000000);
    }
  });

  it("produces different streams for different seeds", () => {
    const a = Array.from({ length: 10 }, makeRng(1));
    const b = Array.from({ length: 10 }, makeRng(2));
    expect(a).not.toEqual(b);
  });
});

describe("shuffle / hashSeed", () => {
  it("shuffle is a permutation (no loss, no dup) and deterministic per rng", () => {
    const src = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const out1 = shuffle(src, makeRng(hashSeed("seed-x")));
    const out2 = shuffle(src, makeRng(hashSeed("seed-x")));
    expect(out1).toEqual(out2);
    expect([...out1].sort((p, q) => p - q)).toEqual(src);
    expect(src).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // input untouched
  });

  it("hashSeed is a stable 32-bit unsigned hash", () => {
    expect(hashSeed("u1-l1")).toBe(hashSeed("u1-l1"));
    expect(hashSeed("u1-l1")).not.toBe(hashSeed("u1-l2"));
    const h = hashSeed("anything");
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(0xffffffff);
  });
});

// ---- generator invariants over the real courses (EN + RU) ----
for (const lang of LANGS) {
  describe(`course invariants [${lang}]`, () => {
    const course = getCourse(lang);
    const all = allExercises(course);

    it("select_image offers >=4 distinct-id choices with the correct id present exactly once", () => {
      const sis = all.filter((e) => e.type === "select_image");
      expect(sis.length).toBeGreaterThan(0);
      for (const ex of sis) {
        if (ex.type !== "select_image") continue;
        // Early units: 4 choices; later units (difficulty curve) add a 5th distractor.
        expect(ex.choices.length).toBeGreaterThanOrEqual(4);
        const ids = ex.choices.map((c) => c.id);
        expect(new Set(ids).size).toBe(ids.length); // all ids distinct
        // The correct card must appear exactly once — else tapping a duplicate grades correct.
        expect(ids.filter((id) => id === ex.correctId)).toHaveLength(1);
      }
    });

    it("no unit ends with a 1-word vocab lesson (4+1 -> 3+2 rebalance)", () => {
      for (const u of course.units) {
        const vocabLessons = u.lessons.filter((l) => l.kind === "vocab");
        if (vocabLessons.length > 1) {
          const last = vocabLessons[vocabLessons.length - 1];
          expect(last.newWords.length).toBeGreaterThanOrEqual(2);
        }
      }
    });

    it("every match_pairs has >=3 unique glosses (no ambiguous RU/EN pairs)", () => {
      const mps = all.filter((e) => e.type === "match_pairs");
      for (const ex of mps) {
        if (ex.type !== "match_pairs") continue;
        const glosses = ex.pairs.map((p) => p.en);
        expect(glosses.length).toBeGreaterThanOrEqual(3);
        expect(new Set(glosses).size).toBe(glosses.length);
      }
    });

    it("match_pairs columns are pre-shuffled & complete (renderer needs no Math.random)", () => {
      const mps = all.filter((e) => e.type === "match_pairs");
      for (const ex of mps) {
        if (ex.type !== "match_pairs") continue;
        // `columns` is added by the generator (CONTRACT §7-F7); typed loosely here
        // until F1 adds the optional field to MatchPairsExercise.
        const cols = (ex as unknown as { columns?: { az: unknown[]; en: unknown[] } }).columns;
        expect(cols).toBeTruthy();
        expect(cols!.az).toHaveLength(ex.pairs.length);
        expect(cols!.en).toHaveLength(ex.pairs.length);
      }
    });

    it("no word bank / choice set contains a duplicated surface (the 'nə twice' regression)", () => {
      for (const ex of all) {
        if (ex.type === "translate" || ex.type === "arrange") {
          const bank = ex.type === "translate" ? ex.wordBank : ex.tiles;
          // Tiles may legitimately repeat a real word inside the SAME phrase
          // (e.g. correctOrder has it twice), so only assert distractor uniqueness
          // against the canonical-keyed sample: the answer tokens are allowed dups.
          const answerTokens =
            ex.type === "arrange"
              ? ex.correctOrder.map(canonicalLexeme)
              : [];
          const extras = bank
            .map(canonicalLexeme)
            .filter((tok) => !answerTokens.includes(tok));
          expect(new Set(extras).size).toBe(extras.length);
        }
        if (ex.type === "multiple_choice") {
          expect(new Set(ex.choices).size).toBe(ex.choices.length);
        }
        if (ex.type === "listen_choose") {
          expect(new Set(ex.choices).size).toBe(ex.choices.length);
        }
      }
    });

    it("every exercise grades its own ideal answer as correct", () => {
      for (const ex of all) {
        expect(checkAnswer(ex, idealAnswer(ex))).toBe(true);
      }
    });

    it("lessons stay light (estimatedMinutes ~4)", () => {
      for (const u of course.units) {
        for (const l of u.lessons) {
          expect(l.estimatedMinutes).toBeLessThanOrEqual(5);
        }
      }
    });
  });
}

// ---- new exercise variety (CONTRACT §1) ----
describe("new exercise types are present & well-formed", () => {
  const course = getCourse("en");
  const all = allExercises(course);

  it("generates az2en typed production (type_answer, direction az2en)", () => {
    const typed = all.filter((e) => e.type === "type_answer");
    expect(typed.length).toBeGreaterThan(0);
    for (const ex of typed) {
      if (ex.type !== "type_answer") continue;
      expect(ex.direction).toBe("az2en");
      expect(ex.accepted.length).toBeGreaterThan(0);
      // accepted answers must be canonical (grade.ts compares canonically)
      for (const a of ex.accepted) expect(a).toBe(canonicalLexeme(a));
      expect(ex.prompt.length).toBeGreaterThan(0);
      // a correctly-typed answer (the display gloss) grades correct
      expect(checkAnswer(ex, ex.display ?? ex.accepted[0])).toBe(true);
    }
  });

  it("generates dictation (arrange with dictation:true, AZ audio)", () => {
    const dict = all.filter((e) => e.type === "arrange" && (e as { dictation?: boolean }).dictation === true);
    expect(dict.length).toBeGreaterThan(0);
    for (const ex of dict) {
      if (ex.type !== "arrange") continue;
      expect(ex.audio.length).toBeGreaterThan(0); // AZ phrase to transcribe
      expect(ex.correctOrder.length).toBeGreaterThanOrEqual(2); // multi-token
      expect(checkAnswer(ex, ex.correctOrder)).toBe(true);
    }
  });

  it("generates modest speak items (1 per phrase lesson)", () => {
    const speaks = all.filter((e) => e.type === "speak");
    expect(speaks.length).toBeGreaterThan(0);
    const phraseLessons = course.units.flatMap((u) => u.lessons).filter((l) => l.kind === "phrases");
    // at most one speak item per phrase lesson — keep volume modest
    for (const l of phraseLessons) {
      const n = l.exercises.filter((e) => e.type === "speak").length;
      expect(n).toBeLessThanOrEqual(1);
    }
    for (const ex of speaks) {
      if (ex.type !== "speak") continue;
      expect(ex.audio.length).toBeGreaterThan(0);
      expect(ex.accepted.length).toBeGreaterThan(0);
      expect(checkAnswer(ex, ex.display ?? ex.accepted[0])).toBe(true);
    }
  });

  it("keeps the canonical en2az word-bank production", () => {
    const en2az = all.filter((e) => e.type === "translate" && e.direction === "en2az");
    expect(en2az.length).toBeGreaterThan(0);
  });
});

// ---- difficulty curve & cross-unit interleaving ----
describe("difficulty curve", () => {
  const course = getCourse("en");

  it("later units drop the printed AZ label from select_image choices", () => {
    const lateUnit = course.units.find((u) => u.index >= 4);
    expect(lateUnit).toBeTruthy();
    const lateSelects = lateUnit!.lessons
      .flatMap((l) => l.exercises)
      .filter((e) => e.type === "select_image");
    expect(lateSelects.length).toBeGreaterThan(0);
    for (const ex of lateSelects) {
      if (ex.type !== "select_image") continue;
      // labels are blanked (emoji + audio carry the choice) and there are 5 choices
      expect(ex.choices.every((c) => c.label === "")).toBe(true);
      expect(ex.choices.length).toBe(5);
    }
  });

  it("early units keep the AZ label and 4 choices", () => {
    const earlyUnit = course.units[0];
    const earlySelects = earlyUnit.lessons
      .flatMap((l) => l.exercises)
      .filter((e) => e.type === "select_image");
    for (const ex of earlySelects) {
      if (ex.type !== "select_image") continue;
      expect(ex.choices.length).toBe(4);
      expect(ex.choices.some((c) => c.label.length > 0)).toBe(true);
    }
  });

  it("review items are interleaved, not all clustered at the very end", () => {
    // Pick a later-unit vocab lesson that has prior vocab to interleave + a full chunk.
    const lesson = course.units
      .filter((u) => u.index >= 2)
      .flatMap((u) => u.lessons)
      .find((l) => l.kind === "vocab" && l.exercises.length >= 8 && l.newWords.length >= 2);
    expect(lesson).toBeTruthy();
    const types = lesson!.exercises.map((e) => e.type);
    // An introduction (select_image) must appear before the last exercise — i.e.
    // the lesson does not end with a solid block of nothing-but-review; intro/
    // production are mixed through.
    expect(types.indexOf("select_image")).toBeGreaterThanOrEqual(0);
    expect(types.indexOf("select_image")).toBeLessThan(types.length - 1);
  });
});

describe("cross-unit interleaving", () => {
  const course = getCourse("en");

  it("a later unit's lessons reference at least one earlier-unit lexeme", () => {
    // Build the set of lexemes owned by unit 0, then confirm a much later unit's
    // exercises surface at least one of them (review threading / global distractors).
    const u0Lex = new Set(course.units[0].vocab.map((v) => canonicalLexeme(v.lex ?? v.az)));
    const lateUnit = course.units.find((u) => u.index >= 5);
    expect(lateUnit).toBeTruthy();
    const lateLex = new Set(
      lateUnit!.lessons.flatMap((l) => l.exercises).flatMap((e) => e.lexemes),
    );
    const overlap = [...lateLex].filter((lx) => u0Lex.has(lx));
    expect(overlap.length).toBeGreaterThan(0);
  });
});

// ---- determinism ----
describe("determinism", () => {
  for (const lang of LANGS) {
    it(`two builds of the ${lang} course are deep-equal`, () => {
      const a = buildCourse(UNITS, { ...META, fromLang: lang }, lang);
      const b = buildCourse(UNITS, { ...META, fromLang: lang }, lang);
      expect(a).toEqual(b);
    });
  }

  it("buildLexemeIndex returns a stable, cached map per language", () => {
    // (buildLexemeIndex is imported lazily to avoid an unused import when the
    //  cache test is the only consumer.)
    return import("./generate").then(({ buildLexemeIndex }) => {
      const c = getCourse("en");
      const i1 = buildLexemeIndex(c);
      const i2 = buildLexemeIndex(c);
      expect(i2).toBe(i1); // same reference -> cached
      expect(i1.size).toBeGreaterThan(0);
      // every exercise listed under a lexeme actually trains that lexeme
      for (const [lx, exs] of i1) {
        for (const e of exs) expect(e.lexemes).toContain(lx);
      }
    });
  });
});

describe("acceptedGlosses", () => {
  it("accepts the plain word without its note, and each alternative", () => {
    expect(acceptedGlosses("Пожалуйста (будьте добры)")).toContain("пожалуйста");
    expect(acceptedGlosses("Да (разг.)")).toContain("да");
    expect(acceptedGlosses("Bye / See you later")).toEqual(expect.arrayContaining(["bye", "see you later"]));
  });
});
