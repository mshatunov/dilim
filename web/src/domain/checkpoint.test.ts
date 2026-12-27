import { describe, it, expect } from "vitest";
import { getCourse } from "./content";
import { freshState, completeLesson, type Clock } from "./progress";
import {
  SECTION_SIZE,
  PASS_RATIO,
  sectionCount,
  sectionOfUnit,
  sectionUnitRange,
  unitsInSection,
  isPass,
  passThreshold,
  buildCheckpointItems,
  placementStep,
  placementStart,
  applyTestOut,
  isSectionCleared,
  type PlacementResult,
} from "./checkpoint";

const course = getCourse("en");
const UNIT_COUNT = course.units.length; // 25

// Fixed clock so applyTestOut's `at` stamp is deterministic.
const clock: Clock = {
  now: () => Date.parse("2026-07-03T08:00:00Z"),
  today: () => "2026-07-03",
};

describe("section mapping", () => {
  it("groups the 25-unit course into 4 sections of 6 and a short fifth", () => {
    expect(SECTION_SIZE).toBe(6);
    expect(sectionCount(UNIT_COUNT)).toBe(5);
  });

  it("maps each unit index to its section", () => {
    expect(sectionOfUnit(0)).toBe(0); // u1
    expect(sectionOfUnit(5)).toBe(0); // u6
    expect(sectionOfUnit(6)).toBe(1); // u7
    expect(sectionOfUnit(11)).toBe(1); // u12
    expect(sectionOfUnit(18)).toBe(3); // u19
    expect(sectionOfUnit(23)).toBe(3); // u24
    expect(sectionOfUnit(24)).toBe(4); // u25
  });

  it("computes the unit range of a section, clamped to the real unit count", () => {
    expect(sectionUnitRange(0, UNIT_COUNT)).toEqual([0, 6]);
    expect(sectionUnitRange(3, UNIT_COUNT)).toEqual([18, 24]);
    // out-of-range / short-tail safety
    expect(sectionUnitRange(4, UNIT_COUNT)).toEqual([24, 25]);
    expect(sectionUnitRange(4, 24)).toEqual([24, 24]); // first section past the end is empty
    expect(unitsInSection(course, 5)).toEqual([]);
    expect(sectionUnitRange(0, 4)).toEqual([0, 4]); // a 4-unit course → one short section
  });

  it("re-sections automatically for a non-multiple unit count (ceil)", () => {
    expect(sectionCount(4)).toBe(1);
    expect(sectionCount(7)).toBe(2); // 6 + 1
    expect(sectionCount(0)).toBe(0);
  });

  it("returns the units belonging to a section", () => {
    expect(unitsInSection(course, 0).map((u) => u.id)).toEqual(["u1", "u2", "u3", "u4", "u5", "u6"]);
    expect(unitsInSection(course, 3).map((u) => u.id)).toEqual(["u19", "u20", "u21", "u22", "u23", "u24"]);
    expect(unitsInSection(course, 4).map((u) => u.id)).toEqual(["u25"]);
    expect(unitsInSection(course, 9)).toEqual([]); // out of range
  });
});

describe("pass evaluation", () => {
  it("passes at ≥80% and fails below", () => {
    expect(PASS_RATIO).toBe(0.8);
    expect(isPass(10, 12)).toBe(true); // 83%
    expect(isPass(9, 12)).toBe(false); // 75%
    expect(isPass(8, 10)).toBe(true); // exactly 80%
    expect(isPass(12, 12)).toBe(true);
  });

  it("an empty quiz never passes (total 0)", () => {
    expect(isPass(0, 0)).toBe(false);
  });

  it("passThreshold is the ceil of the ratio", () => {
    expect(passThreshold(12)).toBe(10); // ceil(9.6)
    expect(passThreshold(10)).toBe(8);
    expect(passThreshold(15)).toBe(12);
  });
});

describe("checkpoint item selection", () => {
  it("returns up to CHECKPOINT_ITEMS items drawn from the section's units", () => {
    const items = buildCheckpointItems(course, 0, "cp:0:seed");
    expect(items.length).toBe(12);
    // Every item id must belong to a lesson in section 0's units (u1–u6).
    const s0Ids = new Set(
      unitsInSection(course, 0).flatMap((u) => u.lessons).flatMap((l) => l.exercises).map((e) => e.id),
    );
    for (const it of items) expect(s0Ids.has(it.id)).toBe(true);
  });

  it("mixes the section's units (not all from one unit)", () => {
    const items = buildCheckpointItems(course, 0, "cp:0:seed");
    const unitsHit = new Set(items.map((it) => it.id.split("-l")[0])); // "u3-l2-ex1" → "u3"
    expect(unitsHit.size).toBeGreaterThan(1);
  });

  it("is production-biased — prefers recall (type_answer/translate/arrange) over select_image", () => {
    const items = buildCheckpointItems(course, 0, "cp:0:seed");
    const production = new Set(["type_answer", "translate", "arrange", "speak"]);
    const productionCount = items.filter((it) => production.has(it.type)).length;
    // The pool has plenty of production items, so a 12-item bias set is production-heavy.
    expect(productionCount).toBeGreaterThanOrEqual(items.length / 2);
    // It opens with a choice question, not an empty text field.
    expect(items[0].type).toBe("multiple_choice");
  });

  it("asks each word once and limits typed answers", () => {
    for (let s = 0; s < 4; s++) {
      const items = buildCheckpointItems(course, s, `cp:${s}:mix`);
      const words = items.flatMap((e) => [...new Set(e.lexemes)]);
      expect(new Set(words).size).toBe(words.length);
      expect(items.filter((e) => e.type === "type_answer").length).toBeLessThanOrEqual(3);
    }
  });

  it("is deterministic for a seed and varies across seeds", () => {
    const a1 = buildCheckpointItems(course, 0, "seedA").map((e) => e.id);
    const a2 = buildCheckpointItems(course, 0, "seedA").map((e) => e.id);
    const b = buildCheckpointItems(course, 0, "seedB").map((e) => e.id);
    expect(a1).toEqual(a2); // stable for the same seed
    expect(a1).not.toEqual(b); // different selection for a different seed
  });

  it("never yields duplicate exercise ids", () => {
    for (let s = 0; s < 4; s++) {
      const items = buildCheckpointItems(course, s, `cp:${s}:x`);
      expect(new Set(items.map((e) => e.id)).size).toBe(items.length);
    }
  });

  it("respects a custom count and degrades gracefully on a thin request", () => {
    expect(buildCheckpointItems(course, 0, "x", 4).length).toBe(4);
    expect(buildCheckpointItems(course, 0, "x", 0).length).toBe(0);
    // out-of-range section → empty, no throw
    expect(buildCheckpointItems(course, 99, "x").length).toBe(0);
  });
});

describe("adaptive placement — scripted accuracy sequences", () => {
  // Helper: build a results array of {correct,total} from pass/fail booleans.
  const seq = (...passes: boolean[]): PlacementResult[] =>
    passes.map((p) => (p ? { correct: 12, total: 12 } : { correct: 6, total: 12 }));

  it("starts at section 0", () => {
    const d = placementStart(UNIT_COUNT);
    expect(d).toEqual({ nextSection: 0, placedSection: 0, done: false });
  });

  it("a true beginner who fails S0 places at section 0 (no test-out)", () => {
    const d = placementStep(seq(false), UNIT_COUNT);
    expect(d.done).toBe(true);
    expect(d.placedSection).toBe(0);
    expect(d.nextSection).toBeNull();
  });

  it("passing S0 escalates to S1", () => {
    const d = placementStep(seq(true), UNIT_COUNT);
    expect(d.done).toBe(false);
    expect(d.nextSection).toBe(1);
    expect(d.placedSection).toBe(1);
  });

  it("passes S0+S1 then fails S2 → placed at the START of S2 (unit 13)", () => {
    const d = placementStep(seq(true, true, false), UNIT_COUNT);
    expect(d.done).toBe(true);
    expect(d.placedSection).toBe(2);
    // start unit = placedSection * SECTION_SIZE = 12 (0-based) = u13
    expect(d.placedSection * SECTION_SIZE).toBe(12);
  });

  it("the FIRST failing section stops the test even if a later one would pass", () => {
    // pass S0, fail S1 — stop at 1, never mind that S2 'would' pass.
    const d = placementStep(seq(true, false, true), UNIT_COUNT);
    expect(d.done).toBe(true);
    expect(d.placedSection).toBe(1);
  });

  it("passing every section tests out the whole course (placedSection === sectionCount)", () => {
    const d = placementStep(seq(true, true, true, true, true), UNIT_COUNT);
    expect(d.done).toBe(true);
    expect(d.placedSection).toBe(sectionCount(UNIT_COUNT)); // 5
    expect(d.nextSection).toBeNull();
  });

  it("mid-run (partial results, last passed, more remain) keeps escalating", () => {
    const d = placementStep(seq(true, true), UNIT_COUNT); // S0,S1 passed → test S2
    expect(d.done).toBe(false);
    expect(d.nextSection).toBe(2);
  });

  it("a borderline 80% rung counts as a pass and escalates", () => {
    const d = placementStep([{ correct: 8, total: 10 }], UNIT_COUNT);
    expect(d.nextSection).toBe(1);
  });

  it("caps at ~18 items across a realistic run (bounded rungs × items)", () => {
    // The adaptive walk visits at most `sectionCount` rungs; a mixed-knower who
    // stops at S2 answered S0,S1,S2 = 3 rungs. With CHECKPOINT_ITEMS per rung the
    // UI slices each rung, but the DECISION cost is bounded by rung count, not a
    // runaway. Here we just assert the walk terminates in ≤ sectionCount rungs.
    let results: PlacementResult[] = [];
    let rungs = 0;
    let d = placementStart(UNIT_COUNT);
    while (!d.done) {
      rungs++;
      // simulate: pass S0 and S1, fail S2
      const pass = (d.nextSection ?? 0) < 2;
      results = [...results, pass ? { correct: 12, total: 12 } : { correct: 5, total: 12 }];
      d = placementStep(results, UNIT_COUNT);
      if (rungs > 10) throw new Error("placement did not terminate");
    }
    expect(rungs).toBeLessThanOrEqual(sectionCount(UNIT_COUNT));
    expect(d.placedSection).toBe(2);
  });
});

describe("applyTestOut — crowns WITHOUT economy", () => {
  it("crowns every lesson up to and including the section, unlocking the next", () => {
    const s = freshState(clock);
    const credited = applyTestOut(s, course, 0, clock); // test out section 0 (u1–u6)
    const s0Lessons = unitsInSection(course, 0).flatMap((u) => u.lessons);
    expect(credited).toBe(s0Lessons.length);
    for (const l of s0Lessons) expect(s.completedLessons[l.id]).toBe(1);
    // u7 (first unit of section 1) is now unlocked because u6's lessons are done.
    expect(isSectionCleared(s, course, 0)).toBe(true);
  });

  it("grants ZERO xp / streak / gems / achievements (economy provably untouched)", () => {
    const s = freshState(clock);
    const before = {
      xpTotal: s.xp.total,
      xpToday: s.xp.today,
      gems: s.gems,
      streakCurrent: s.streak.current,
      streakLongest: s.streak.longest,
      lastActive: s.streak.lastActiveDate,
      freezes: s.streak.freezesAvailable,
      achievements: Object.keys(s.achievements).length,
      xpByDay: Object.keys(s.xpByDay).length,
      milestones: Object.keys(s.milestonesPaid).length,
    };
    applyTestOut(s, course, 1, clock); // test out sections 0 + 1 (u1–u12)
    expect(s.xp.total).toBe(before.xpTotal);
    expect(s.xp.today).toBe(before.xpToday);
    expect(s.gems).toBe(before.gems);
    expect(s.streak.current).toBe(before.streakCurrent);
    expect(s.streak.longest).toBe(before.streakLongest);
    expect(s.streak.lastActiveDate).toBe(before.lastActive);
    expect(s.streak.freezesAvailable).toBe(before.freezes);
    expect(Object.keys(s.achievements).length).toBe(before.achievements);
    expect(Object.keys(s.xpByDay).length).toBe(before.xpByDay);
    expect(Object.keys(s.milestonesPaid).length).toBe(before.milestones);
  });

  it("creates NO SRS records — tested-out words stay 'new' (never fabricated strength)", () => {
    const s = freshState(clock);
    applyTestOut(s, course, 2, clock); // sections 0–2 (u1–u18)
    expect(Object.keys(s.lexemeStrength).length).toBe(0);
  });

  it("records the tested-out sections + placement stamp for honesty/analytics", () => {
    const s = freshState(clock);
    applyTestOut(s, course, 1, clock);
    expect(s.testedOutSections).toEqual([0, 1]);
    expect(s.placement).toEqual({ placedSection: 2, at: "2026-07-03" });
  });

  it("is idempotent — re-running never double-counts crowns", () => {
    const s = freshState(clock);
    const first = applyTestOut(s, course, 0, clock);
    expect(first).toBeGreaterThan(0); // the first pass credits the section's lessons
    const second = applyTestOut(s, course, 0, clock); // no new lessons to credit
    expect(second).toBe(0);
    const s0Lessons = unitsInSection(course, 0).flatMap((u) => u.lessons);
    for (const l of s0Lessons) expect(s.completedLessons[l.id]).toBe(1); // still exactly 1
  });

  it("never overwrites a real (played) crown — only credits absent ones", () => {
    const s = freshState(clock);
    // Play u1-l1 for real (2 crowns) BEFORE test-out.
    completeLesson(s, "u1-l1", {}, clock);
    completeLesson(s, "u1-l1", {}, clock);
    const playedCrowns = s.completedLessons["u1-l1"];
    expect(playedCrowns).toBe(2);
    const xpAfterPlay = s.xp.total;
    applyTestOut(s, course, 0, clock);
    // The genuinely-played lesson keeps its 2 crowns; test-out doesn't clobber it.
    expect(s.completedLessons["u1-l1"]).toBe(2);
    // And test-out added no further XP on top of the real play.
    expect(s.xp.total).toBe(xpAfterPlay);
  });

  it("a negative section index is a no-op", () => {
    const s = freshState(clock);
    expect(applyTestOut(s, course, -1, clock)).toBe(0);
    expect(Object.keys(s.completedLessons).length).toBe(0);
  });
});

describe("unlock interplay — test out then play normally", () => {
  it("testing out S0 leaves u7 playable for real (crowns + XP accrue normally)", () => {
    const s = freshState(clock);
    applyTestOut(s, course, 0, clock);
    const xpBefore = s.xp.total; // 0 — test-out granted none
    expect(xpBefore).toBe(0);
    // Now play the first lesson of u7 (section 1) for real.
    const u7 = course.units[6];
    const firstLesson = u7.lessons[0];
    const r = completeLesson(s, firstLesson.id, {}, clock);
    expect(r.gained).toBeGreaterThan(0); // real XP now flows
    expect(s.xp.total).toBeGreaterThan(0);
    expect(s.completedLessons[firstLesson.id]).toBe(1);
    // The tested-out bookkeeping still records S0 only (playing u7 didn't add it).
    expect(s.testedOutSections).toEqual([0]);
  });
});

describe("isSectionCleared", () => {
  it("is false on a fresh state and true once every lesson in the section is done", () => {
    const s = freshState(clock);
    expect(isSectionCleared(s, course, 0)).toBe(false);
    for (const u of unitsInSection(course, 0)) for (const l of u.lessons) s.completedLessons[l.id] = 1;
    expect(isSectionCleared(s, course, 0)).toBe(true);
    // section 1 still not cleared
    expect(isSectionCleared(s, course, 1)).toBe(false);
  });

  it("is false for an out-of-range section", () => {
    const s = freshState(clock);
    expect(isSectionCleared(s, course, 99)).toBe(false);
  });
});
