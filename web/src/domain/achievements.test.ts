import { describe, it, expect } from "vitest";
import { BADGES, checkAchievements, markBadgesSeen } from "./achievements";
import { freshState } from "./progress";
import type { Clock } from "./progress";

const clock: Clock = { now: () => 0, today: () => "2026-06-28" };

describe("achievements", () => {
  it("unlocks first_lesson + xp_100 when conditions are met, idempotently", () => {
    const s = freshState(clock);
    s.completedLessons["u1-l1"] = 1;
    s.xp.total = 120;
    const first = checkAchievements(s, {}, clock);
    expect(first).toContain("first_lesson");
    expect(first).toContain("xp_100");
    expect(s.achievements["first_lesson"].unlockedAt).toBe("2026-06-28");
    // re-running does not re-unlock
    const again = checkAchievements(s, {}, clock);
    expect(again).toEqual([]);
  });

  it("grants lesson_ace only when a perfect lesson is reported", () => {
    const s = freshState(clock);
    s.completedLessons["u1-l1"] = 1;
    expect(checkAchievements(s, { perfectLesson: false }, clock)).not.toContain("lesson_ace");
    expect(checkAchievements(s, { perfectLesson: true }, clock)).toContain("lesson_ace");
  });

  it("streak + vocab badges fire at thresholds", () => {
    const s = freshState(clock);
    s.streak.longest = 7;
    for (let i = 0; i < 25; i++) s.lexemeStrength["w" + i] = { ef: 2.5, interval: 1, reps: 1, due: "2026-06-29", lastReview: "2026-06-28", lapses: 0 };
    const unlocked = checkAchievements(s, {}, clock);
    expect(unlocked).toContain("streak_3");
    expect(unlocked).toContain("streak_7");
    expect(unlocked).toContain("learned_25");
  });

  it("every badge has a unique id and a test", () => {
    const ids = BADGES.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const b of BADGES) expect(typeof b.test).toBe("function");
  });

  it("markBadgesSeen flips seen flags", () => {
    const s = freshState(clock);
    s.completedLessons["u1-l1"] = 1;
    checkAchievements(s, {}, clock);
    expect(Object.values(s.achievements).some((a) => !a.seen)).toBe(true);
    markBadgesSeen(s);
    expect(Object.values(s.achievements).every((a) => a.seen)).toBe(true);
  });
});
