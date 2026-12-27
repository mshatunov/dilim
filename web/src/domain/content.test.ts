import { describe, it, expect } from "vitest";
import { course } from "./content";
import { buildLexemeIndex } from "./generate";
import { checkAnswer, idealAnswer } from "./grade";
import { canonicalLexeme } from "./types";

describe("course shape & portioning", () => {
  it("has the full A1 unit set (25 units), each with lessons", () => {
    expect(course.units.length).toBe(25);
    for (const u of course.units) expect(u.lessons.length).toBeGreaterThan(0);
  });

  it("every unit ends with a phrase lesson (the production capstone)", () => {
    for (const u of course.units) {
      const phraseLessons = u.lessons.filter((l) => l.kind === "phrases");
      expect(phraseLessons.length, `unit ${u.id} has no phrase lesson`).toBe(1);
      // the phrase lesson is the LAST lesson in the unit
      expect(u.lessons[u.lessons.length - 1].kind, `unit ${u.id} phrase lesson not last`).toBe("phrases");
    }
  });

  it("lesson IDs are unique and stable across rebuilds", () => {
    const ids = course.units.flatMap((u) => u.lessons.map((l) => l.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("vocab lessons portion ~10-14 exercises (bite-sized)", () => {
    const vocab = course.units.flatMap((u) => u.lessons).filter((l) => l.kind === "vocab");
    for (const l of vocab) {
      expect(l.exercises.length).toBeGreaterThanOrEqual(8);
      expect(l.exercises.length).toBeLessThanOrEqual(16);
    }
  });
});

describe("exercise invariants (every generated exercise is well-formed)", () => {
  const all = course.units.flatMap((u) => u.lessons).flatMap((l) => l.exercises);

  it("every exercise id is unique", () => {
    const ids = all.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the ideal answer always grades as correct", () => {
    for (const ex of all) {
      expect(checkAnswer(ex, idealAnswer(ex)), `failed: ${ex.id} (${ex.type})`).toBe(true);
    }
  });

  it("multiple_choice/listen correct option is present in choices", () => {
    for (const ex of all) {
      if (ex.type === "multiple_choice" || ex.type === "listen_choose") {
        expect(ex.choices).toContain(ex.correct);
      }
    }
  });

  it("select_image correctId resolves and choices are distinct & answerable", () => {
    for (const ex of all) {
      if (ex.type === "select_image") {
        const correct = ex.choices.find((c) => c.id === ex.correctId);
        expect(correct).toBeTruthy();
        expect(ex.choices.length).toBeGreaterThanOrEqual(2);
        // Every card is distinguishable by its choice `id` (the effective lexeme),
        // which must always be unique — this is the real answerability guarantee.
        const ids = ex.choices.map((c) => c.id);
        expect(new Set(ids).size, `dup choice id in ${ex.id}`).toBe(ids.length);
        // Later units (the difficulty curve) hide the printed AZ label and lean on
        // emoji+audio, so labels may be empty there; WHEN labels are shown they must
        // still be unique so no two visible cards collide.
        const labels = ex.choices.map((c) => c.label).filter((l) => l !== "");
        expect(new Set(labels).size, `dup visible label in ${ex.id}`).toBe(labels.length);
      }
    }
  });

  it("translate accepted answers are non-empty and canonical; answer is in the word bank", () => {
    for (const ex of all) {
      if (ex.type === "translate") {
        expect(ex.accepted.length).toBeGreaterThan(0);
        for (const a of ex.accepted) expect(a).toBe(canonicalLexeme(a));
        // the accepted answer must be buildable from the word-bank tiles:
        // every token of the answer appears among the tiles' tokens (a tile may
        // itself be a multi-word phrase, e.g. "çox sağ ol").
        const bankTokens = ex.wordBank.flatMap((t) => canonicalLexeme(t).split(" "));
        for (const w of ex.accepted[0].split(" ")) {
          expect(bankTokens, `answer "${ex.accepted[0]}" needs token "${w}"`).toContain(w);
        }
      }
    }
  });

  it("arrange tiles are a superset of correctOrder", () => {
    for (const ex of all) {
      if (ex.type === "arrange") {
        for (const w of ex.correctOrder) expect(ex.tiles).toContain(w);
      }
    }
  });

  it("match_pairs have no duplicate English (avoids ambiguous matches)", () => {
    for (const ex of all) {
      if (ex.type === "match_pairs") {
        const ens = ex.pairs.map((p) => p.en);
        expect(new Set(ens).size).toBe(ens.length);
      }
    }
  });

  it("every exercise declares canonical lexemes", () => {
    for (const ex of all) {
      expect(ex.lexemes.length).toBeGreaterThan(0);
      for (const lx of ex.lexemes) expect(lx).toBe(canonicalLexeme(lx));
    }
  });
});

describe("no homonym SRS-key collisions", () => {
  it("no two distinct vocab items share an effective lexeme id", () => {
    const byLex = new Map<string, Set<string>>();
    for (const u of course.units) {
      for (const v of u.vocab) {
        const k = canonicalLexeme(v.lex ?? v.az);
        if (!byLex.has(k)) byLex.set(k, new Set());
        byLex.get(k)!.add(v.en);
      }
    }
    for (const [lex, meanings] of byLex) {
      expect(meanings.size, `Homonym collision on '${lex}': ${[...meanings].join(", ")}`).toBe(1);
    }
  });

  // Tighter than the homonym check above: catch the same AZ surface re-taught as a
  // vocab card in two different units with the SAME gloss. Per CONTRACT §1, any
  // cross-unit-duplicate word must be consciously disambiguated with a distinct
  // `lex` (a genuine second sense) — a bare same-gloss duplicate is almost always
  // an accidental re-introduction that double-counts in the SRS UI. The author
  // should either drop the duplicate or, if the senses truly differ, set `lex`.
  it("no same-gloss cross-unit vocab duplicates (give a real second sense a distinct lex)", () => {
    // surface (canonical az) -> map of gloss -> set of unit ids carrying it
    const bySurface = new Map<string, Map<string, Set<string>>>();
    for (const u of course.units) {
      for (const v of u.vocab) {
        const surface = canonicalLexeme(v.az);
        const byGloss = bySurface.get(surface) ?? new Map<string, Set<string>>();
        const units = byGloss.get(v.en) ?? new Set<string>();
        units.add(u.id);
        byGloss.set(v.en, units);
        bySurface.set(surface, byGloss);
      }
    }
    const offenders: string[] = [];
    for (const [surface, byGloss] of bySurface) {
      for (const [gloss, units] of byGloss) {
        if (units.size > 1) offenders.push(`'${surface}' ("${gloss}") in ${[...units].join(" + ")}`);
      }
    }
    expect(offenders, `Same-gloss cross-unit duplicate(s): ${offenders.join("; ")}`).toEqual([]);
  });
});

describe("lexeme index (Practice SRS wiring)", () => {
  it("indexes real lexemes back to exercises that train them", () => {
    const idx = buildLexemeIndex(course);
    expect(idx.size).toBeGreaterThan(40);
    // a known word should resolve to >=1 exercise
    const salam = canonicalLexeme("Salam");
    expect(idx.get(salam)?.length).toBeGreaterThan(0);
  });

  it("phrase exercises link to constituent words, not the whole phrase", () => {
    const idx = buildLexemeIndex(course);
    // 'mən' appears inside phrases and should be individually trackable
    expect(idx.has(canonicalLexeme("mən"))).toBe(true);
  });
});
