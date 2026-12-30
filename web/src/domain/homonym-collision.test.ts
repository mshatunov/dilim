import { describe, it, expect } from "vitest";
import { course } from "./content";
import { buildLexemeIndex } from "./generate";
import { canonicalLexeme } from "./types";
import * as P from "./progress";

// Regression test for the homonym fix: "yemək" means both "food" (U6 noun) and
// "to eat" (U10 verb). They display/sound identical but must NOT share one SRS
// record, or mastering one would reset the other. The verb carries a `lex`
// override so its effective LexemeId is distinct.
describe("homonym fix: yemək (food) vs yemək (to eat)", () => {
  const FOOD = canonicalLexeme("yemək");
  const VERB = canonicalLexeme("yemək#verb");

  it("food and verb resolve to DIFFERENT effective lexeme ids", () => {
    const allVocab = course.units.flatMap((u) => u.vocab);
    const food = allVocab.find((v) => v.az === "yemək" && v.en === "food");
    const verb = allVocab.find((v) => v.az === "yemək" && v.en === "to eat");
    expect(food).toBeDefined();
    expect(verb).toBeDefined();
    expect(food!.lex).toBeUndefined();
    expect(verb!.lex).toBe("yemək#verb");
    expect(canonicalLexeme(food!.lex ?? food!.az)).toBe(FOOD);
    expect(canonicalLexeme(verb!.lex ?? verb!.az)).toBe(VERB);
    expect(FOOD).not.toBe(VERB);
  });

  it("the lexeme index keeps food and verb exercises separate (cross-unit review allowed)", () => {
    const idx = buildLexemeIndex(course);
    const foodEx = idx.get(FOOD) ?? [];
    const verbEx = idx.get(VERB) ?? [];
    expect(foodEx.length).toBeGreaterThan(0);
    expect(verbEx.length).toBeGreaterThan(0);
    // The two senses must never share an exercise (the homonym-collision guarantee):
    // mastering one sense touches a disjoint set of exercises from the other.
    const foodIds = new Set(foodEx.map((ex) => ex.id));
    const verbIds = new Set(verbEx.map((ex) => ex.id));
    expect([...foodIds].some((id) => verbIds.has(id))).toBe(false);
    // Each sense is INTRODUCED (select_image, the lexeme as the answer) in its own
    // unit — food in U6, verb in U10 — and never in the other's home unit. Later
    // cross-unit interleaving (CONTRACT §1) re-surfaces a sense as a multiple_choice
    // REVIEW item in higher units; those are allowed and stay under the right key.
    const foodIntro = foodEx.filter((ex) => ex.type === "select_image");
    const verbIntro = verbEx.filter((ex) => ex.type === "select_image");
    expect(foodIntro.length).toBeGreaterThan(0);
    expect(verbIntro.length).toBeGreaterThan(0);
    expect(foodIntro.every((ex) => ex.id.startsWith("u6-"))).toBe(true);
    expect(verbIntro.every((ex) => ex.id.startsWith("u10-"))).toBe(true);
    // food never leaks into a U10 (verb home) exercise and verb never into U6 (food home).
    expect(foodEx.every((ex) => !ex.id.startsWith("u10-"))).toBe(true);
    expect(verbEx.every((ex) => !ex.id.startsWith("u6-"))).toBe(true);
  });

  it("SRS progress on one sense does not corrupt the other", () => {
    const state = P.freshState();
    let day = "2025-01-01";
    const clock = { now: () => 0, today: () => day };
    P.reviewLexeme(state, FOOD, 5, clock);
    day = "2025-01-02";
    P.reviewLexeme(state, FOOD, 5, clock); // food now at interval 6
    expect(state.lexemeStrength[FOOD].interval).toBe(6);
    // failing the verb sense must NOT reset the food record
    P.reviewLexeme(state, VERB, 2, clock);
    expect(state.lexemeStrength[FOOD].interval).toBe(6);
    expect(state.lexemeStrength[VERB].interval).toBe(1);
  });
});
