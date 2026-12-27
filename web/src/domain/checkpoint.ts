// checkpoint.ts — PURE section / placement / test-out model. No React, no
// storage, no clock reads beyond the injectable Clock threaded through the one
// state mutation. Everything here is deterministic (seeded RNG from generate.ts)
// so the adaptive placement can be simulated with scripted answer patterns and
// the test-out economy guarantees are unit-assertable.
//
// The course is 25 units grouped into SECTIONS of 6 (S0 u1–u6 … S3 u19–u24, S4 u25).
// Sections are DATA derived here from the unit list, never hardcoded in the UI —
// a longer/shorter course re-sections automatically.
import type { Course, Exercise, ProgressState, Unit } from "./types";
import { makeRng, shuffle, hashSeed } from "./generate";
import { CONFIG, systemClock, type Clock } from "./progress";

// A section holds SECTION_SIZE consecutive units. The final section may be short
// if the unit count isn't a multiple of SECTION_SIZE (it currently is: one unit).
export const SECTION_SIZE = 6;
// Pass bar shared by placement and checkpoints: ≥80% of a section's items correct.
export const PASS_RATIO = 0.8;
// Target quiz length — enough coverage to be meaningful, short enough to stay a
// low-friction assessment (checkpoint) or one adaptive rung (placement).
export const CHECKPOINT_ITEMS = 12;

// Number of sections spanning `unitCount` units (ceil so a short tail still forms
// its own section).
export function sectionCount(unitCount: number): number {
  return Math.max(0, Math.ceil(unitCount / SECTION_SIZE));
}
// 0-based section index that a 0-based unit index belongs to.
export function sectionOfUnit(unitIndex: number): number {
  return Math.floor(unitIndex / SECTION_SIZE);
}
// [startUnitIdx, endUnitIdxExclusive) unit range for a section, clamped to the
// real unit count so the last (possibly short) section never over-reaches.
export function sectionUnitRange(sectionIdx: number, unitCount: number): [number, number] {
  const start = sectionIdx * SECTION_SIZE;
  const end = Math.min(start + SECTION_SIZE, unitCount);
  return [start, end];
}
// The units belonging to a section (empty if the index is out of range).
export function unitsInSection(course: Course, sectionIdx: number): Unit[] {
  const [start, end] = sectionUnitRange(sectionIdx, course.units.length);
  if (start >= end) return [];
  return course.units.slice(start, end);
}

// Pass evaluation shared by placement rungs and section checkpoints. `total===0`
// is treated as NOT passed (an empty quiz can't certify knowledge).
export function isPass(correct: number, total: number): boolean {
  return total > 0 && correct / total >= PASS_RATIO;
}
// The minimum correct answers needed to pass a quiz of `total` items (ceil of the
// ratio) — surfaced so the UI can show "get 10 / 12 to pass" if desired.
export function passThreshold(total: number): number {
  return Math.ceil(total * PASS_RATIO);
}

// Production-biased ordering: an assessment should prefer recall (produce the AZ)
// over recognition (tap an image), so a partial-knower is tested at a realistic
// level rather than passing on 4-way guesses. Lower rank = more preferred.
const TYPE_RANK: Record<Exercise["type"], number> = {
  type_answer: 0, // free-text recall — strongest signal
  translate: 1, // word-bank production
  arrange: 2, // sentence assembly
  speak: 3, // spoken production (degrades gracefully in UI)
  listen_choose: 4, // listening comprehension
  multiple_choice: 5, // meaning recognition
  match_pairs: 6, // pair recognition
  select_image: 7, // easiest — image recognition, least preferred
};

// How many of 12 questions each type may take in the first pass. Twelve typed answers in a
// row wear people out; speech is self-rated and sound may be off, so neither can certify.
const TYPE_SHARE: Record<Exercise["type"], number> = {
  type_answer: 3,
  translate: 3,
  arrange: 2,
  multiple_choice: 4,
  speak: 0,
  listen_choose: 0,
  match_pairs: 0,
  select_image: 0,
};

// Gather a section's candidate exercises across ALL its units' lessons, dedupe by
// id, and order them production-first then seeded-shuffled WITHIN each type rank
// (so the set mixes units and isn't a fixed sequence run-to-run). Pure: the seed
// fully determines the result.
function sectionPool(course: Course, sectionIdx: number, seed: string): Exercise[] {
  const units = unitsInSection(course, sectionIdx);
  const seen = new Set<string>();
  const all: Exercise[] = [];
  for (const u of units) {
    for (const l of u.lessons) {
      for (const e of l.exercises) {
        if (seen.has(e.id)) continue;
        seen.add(e.id);
        all.push(e);
      }
    }
  }
  const rng = makeRng(hashSeed(seed));
  // Shuffle first (breaks the authored order), then a STABLE sort by type rank so
  // production items lead while ties stay in shuffled (mixed-unit) order.
  const shuffled = shuffle(all, rng);
  return shuffled
    .map((e, i) => ({ e, i }))
    .sort((a, b) => TYPE_RANK[a.e.type] - TYPE_RANK[b.e.type] || a.i - b.i)
    .map((x) => x.e);
}

// Build the item set for ONE section checkpoint (or one placement rung): the
// production-biased pool capped at `count`. Deterministic from the seed. Never
// throws on a thin section — returns as many as exist.
export function buildCheckpointItems(
  course: Course,
  sectionIdx: number,
  seed: string,
  count = CHECKPOINT_ITEMS,
): Exercise[] {
  const pool = sectionPool(course, sectionIdx, seed);
  const want = Math.max(0, count);
  const picked: Exercise[] = [];
  const words = new Set<string>();
  const perType = new Map<Exercise["type"], number>();
  const fresh = (e: Exercise) => !e.lexemes.some((x) => words.has(x));
  const take = (e: Exercise) => {
    picked.push(e);
    e.lexemes.forEach((x) => words.add(x));
    perType.set(e.type, (perType.get(e.type) ?? 0) + 1);
  };
  // A mix of types, each word asked once; then any type with a new word; then whatever is left.
  for (const e of pool) if (picked.length < want && fresh(e) && (perType.get(e.type) ?? 0) < Math.ceil((want * TYPE_SHARE[e.type]) / 12)) take(e);
  for (const e of pool) if (picked.length < want && !picked.includes(e) && fresh(e)) take(e);
  for (const e of pool) if (picked.length < want && !picked.includes(e)) take(e);
  // Mixed order, opening with a choice question rather than an empty text field.
  const mixed = shuffle(picked, makeRng(hashSeed(`${seed}:order`)));
  const first = mixed.findIndex((e) => e.type === "multiple_choice");
  if (first > 0) mixed.unshift(...mixed.splice(first, 1));
  return mixed;
}

// ---- Adaptive placement ----
// The placement walks section boundaries from the bottom up. At each rung the
// learner answers that section's checkpoint items; rolling accuracy decides:
//   • pass (≥80%)  → they know this section, escalate to the next;
//   • fail (<80%)  → stop; they belong at the START of this section.
// The FIRST failing section stops the test, so a mixed-knower who aces S0+S1 but
// misses S2 lands at the first unit of S2. Passing every section lands them at
// the course end (all sections tested out).
//
// This is expressed as a pure step function over accumulated per-section results
// so it can be driven by scripted sequences in tests with no UI.

export interface PlacementResult {
  correct: number;
  total: number;
}

export interface PlacementDecision {
  // Section index to test NEXT, or null when the test is over.
  nextSection: number | null;
  // When over: the section the learner is placed AT (start of their real level).
  // 0 means "true beginner — no test-out". Equals sectionCount when they passed
  // everything (whole course tested out).
  placedSection: number;
  done: boolean;
}

// Decide the next step given the results gathered so far (index === section idx).
// `unitCount` bounds how many sections exist. Pure & total.
export function placementStep(results: PlacementResult[], unitCount: number): PlacementDecision {
  const total = sectionCount(unitCount);
  // Walk the contiguous run of PASSED sections from S0.
  let passedThrough = 0;
  for (let i = 0; i < results.length; i++) {
    if (isPass(results[i].correct, results[i].total)) {
      passedThrough = i + 1;
    } else {
      // First failing section — stop, place at its start.
      return { nextSection: null, placedSection: i, done: true };
    }
  }
  // Every gathered section passed. If there are more sections, test the next one;
  // otherwise the whole course is tested out.
  if (passedThrough >= total) {
    return { nextSection: null, placedSection: total, done: true };
  }
  return { nextSection: passedThrough, placedSection: passedThrough, done: false };
}

// Convenience: the very first rung to present when a learner opts into placement.
// Always section 0 (or done immediately if the course has no sections).
export function placementStart(unitCount: number): PlacementDecision {
  return placementStep([], unitCount);
}

// ---- Test-out state mutation (crowns WITHOUT economy) ----
// Grant crown=1 to every not-yet-completed lesson in every unit up to AND
// INCLUDING `sectionIdx`, so the path reads "done" and the next section unlocks —
// but grant NO xp, NO streak, NO gems, NO achievements, and create NO SRS records
// (the learner can still review those words; we never fabricate lexeme strength).
// Idempotent: re-running never double-counts (crowns are set to exactly 1, and an
// already-played lesson with a real crown is left untouched). Records the tested-
// out section indices in state for honesty/analytics.
//
// Returns the count of lessons newly credited (0 if nothing changed) so callers
// can decide whether the action was a no-op.
export function applyTestOut(
  s: ProgressState,
  course: Course,
  sectionIdx: number,
  clock: Clock = systemClock,
): number {
  if (sectionIdx < 0) return 0;
  const lastUnit = Math.min((sectionIdx + 1) * SECTION_SIZE, course.units.length);
  let credited = 0;
  for (let ui = 0; ui < lastUnit; ui++) {
    for (const lesson of course.units[ui].lessons) {
      if ((s.completedLessons[lesson.id] || 0) === 0) {
        s.completedLessons[lesson.id] = 1;
        credited += 1;
      }
    }
  }
  // Bookkeeping: remember which sections were tested out (deduped, sorted) and
  // stamp the placement so Words/Profile can honestly distinguish a tested-out
  // crown from a played one. NO economy side effects — deliberately not touching
  // xp / streak / gems / achievements / lexemeStrength.
  const set = new Set(s.testedOutSections ?? []);
  for (let i = 0; i <= sectionIdx; i++) set.add(i);
  s.testedOutSections = [...set].sort((a, b) => a - b);
  s.placement = { placedSection: Math.max(s.placement?.placedSection ?? 0, sectionIdx + 1), at: clock.today(s.tz) };
  // Reference CONFIG so an accidental economy coupling here would be a visible
  // diff (documents intent: test-out reads config but writes no currency).
  void CONFIG;
  return credited;
}

// True when a section's checkpoint is AVAILABLE: the section's units are unlocked
// up to its frontier (i.e. the PRIOR section is complete/tested-out) but the next
// section isn't yet reachable. Used by Home to render the checkpoint node state.
// A section is "cleared" when all its units' lessons are done (crown≥1).
export function isSectionCleared(s: ProgressState, course: Course, sectionIdx: number): boolean {
  const units = unitsInSection(course, sectionIdx);
  if (units.length === 0) return false;
  return units.every((u) => u.lessons.every((l) => (s.completedLessons[l.id] || 0) > 0));
}
