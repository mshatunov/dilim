import { describe, it, expect, beforeEach } from "vitest";
import {
  CONFIG,
  freshState,
  reconcile,
  syncHearts,
  loseHeart,
  timeToNextHeartMs,
  refillHeartsWithGems,
  refillHeartsFree,
  completeLesson,
  reviewLexeme,
  dueLexemes,
  lexemeStats,
  isLeech,
  courseProgress,
  buyFreeze,
  updateSetting,
  daysBetween,
  addDays,
  canRepairStreak,
  repairStreak,
  repairOfferCost,
  repairCostGems,
  dismissRepair,
  type Clock,
} from "./progress";
import { generateQuests } from "./quests";
import type { ProgressState } from "./types";

// Deterministic, controllable clock for simulating time.
class MockClock implements Clock {
  t: number;
  constructor(iso = "2026-06-01T08:00:00Z") {
    this.t = Date.parse(iso);
  }
  now() {
    return this.t;
  }
  today(_tz: string) {
    return new Date(this.t).toISOString().slice(0, 10);
  }
  advanceMs(ms: number) {
    this.t += ms;
    return this;
  }
  advanceDays(n: number) {
    this.t += n * 86400000;
    return this;
  }
}

describe("date helpers", () => {
  it("daysBetween counts calendar days", () => {
    expect(daysBetween("2026-06-01", "2026-06-01")).toBe(0);
    expect(daysBetween("2026-06-01", "2026-06-02")).toBe(1);
    expect(daysBetween("2026-06-01", "2026-07-01")).toBe(30);
  });
  it("addDays adds calendar days", () => {
    expect(addDays("2026-06-30", 1)).toBe("2026-07-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("hearts", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
  });

  it("starts full and loses one per wrong answer", () => {
    expect(s.hearts.current).toBe(5);
    expect(loseHeart(s, clock)).toBe(4);
    expect(loseHeart(s, clock)).toBe(3);
  });

  it("never drops below zero", () => {
    for (let i = 0; i < 10; i++) loseHeart(s, clock);
    expect(s.hearts.current).toBe(0);
  });

  it("regenerates one heart per regen interval from the loss timestamp", () => {
    loseHeart(s, clock); // 4, clock anchored at loss
    clock.advanceMs(CONFIG.heartRegenMs);
    syncHearts(s, clock);
    expect(s.hearts.current).toBe(5);
  });

  it("carries the remainder so partial progress isn't lost", () => {
    loseHeart(s, clock); // 4
    loseHeart(s, clock); // 3
    clock.advanceMs(CONFIG.heartRegenMs * 1.5);
    syncHearts(s, clock);
    expect(s.hearts.current).toBe(4); // exactly one regenerated
    clock.advanceMs(CONFIG.heartRegenMs * 0.5);
    syncHearts(s, clock);
    expect(s.hearts.current).toBe(5); // remainder completed the next one
  });

  it("timeToNextHeart is 0 when full and positive when not", () => {
    expect(timeToNextHeartMs(s, clock)).toBe(0);
    loseHeart(s, clock);
    expect(timeToNextHeartMs(s, clock)).toBeGreaterThan(0);
    expect(timeToNextHeartMs(s, clock)).toBeLessThanOrEqual(CONFIG.heartRegenMs);
  });

  it("gem refill costs gems and tops up; fails when broke", () => {
    loseHeart(s, clock);
    loseHeart(s, clock);
    s.gems = CONFIG.heartRefillGems;
    expect(refillHeartsWithGems(s, clock)).toBe(true);
    expect(s.hearts.current).toBe(5);
    expect(s.gems).toBe(0);
    loseHeart(s, clock);
    expect(refillHeartsWithGems(s, clock)).toBe(false); // no gems
  });

  it("free practice refill tops up without cost", () => {
    loseHeart(s, clock);
    refillHeartsFree(s, clock);
    expect(s.hearts.current).toBe(5);
  });
});

describe("streak", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
  });

  it("starts at 1 on first activity", () => {
    completeLesson(s, "u1-l1", {}, clock);
    expect(s.streak.current).toBe(1);
  });

  it("does not double-count two lessons the same day", () => {
    completeLesson(s, "u1-l1", {}, clock);
    completeLesson(s, "u1-l2", {}, clock);
    expect(s.streak.current).toBe(1);
  });

  it("increments on consecutive days and tracks longest", () => {
    completeLesson(s, "u1-l1", {}, clock);
    clock.advanceDays(1);
    completeLesson(s, "u1-l2", {}, clock);
    clock.advanceDays(1);
    completeLesson(s, "u1-l3", {}, clock);
    expect(s.streak.current).toBe(3);
    expect(s.streak.longest).toBe(3);
  });

  it("resets to 1 after a missed day with no freeze", () => {
    s.streak.freezeEquipped = false;
    completeLesson(s, "u1-l1", {}, clock);
    clock.advanceDays(2); // skipped a day
    completeLesson(s, "u1-l2", {}, clock);
    expect(s.streak.current).toBe(1);
    expect(s.streak.longest).toBe(1);
  });

  it("a freeze protects one missed day and is consumed", () => {
    s.streak.freezeEquipped = true;
    s.streak.freezesAvailable = 1;
    completeLesson(s, "u1-l1", {}, clock); // streak 1
    clock.advanceDays(1);
    completeLesson(s, "u1-l2", {}, clock); // streak 2
    clock.advanceDays(2); // miss one day -> freeze covers
    completeLesson(s, "u1-l3", {}, clock);
    expect(s.streak.current).toBe(3);
    expect(s.streak.freezesAvailable).toBe(0);
  });

  it("reconcile shows a dead streak but does not consume freezes", () => {
    s.streak.freezeEquipped = false;
    completeLesson(s, "u1-l1", {}, clock);
    clock.advanceDays(3);
    reconcile(s, clock);
    expect(s.streak.current).toBe(0); // shown as dead on open
  });
});

describe("xp & daily goal", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
    s.dailyGoalXp = 20;
  });

  it("awards base + perfect bonus", () => {
    const r = completeLesson(s, "u1-l1", { perfect: true }, clock);
    expect(r.gained).toBe(CONFIG.xpPerLesson + CONFIG.xpPerfectBonus);
    expect(s.xp.total).toBe(15);
  });

  it("fires the goal chest exactly once when crossing the goal", () => {
    const before = s.gems;
    const r1 = completeLesson(s, "u1-l1", { perfect: true }, clock); // 15 today
    expect(r1.goalJustMet).toBe(false);
    const r2 = completeLesson(s, "u1-l2", { perfect: true }, clock); // 30 -> crosses 20
    expect(r2.goalJustMet).toBe(true);
    expect(s.gems).toBe(before + CONFIG.dailyGoalChestGems);
    const r3 = completeLesson(s, "u1-l3", { perfect: true }, clock);
    expect(r3.goalJustMet).toBe(false); // not again same day
  });

  it("resets today's XP on a new day", () => {
    completeLesson(s, "u1-l1", {}, clock);
    expect(s.xp.today).toBe(10);
    clock.advanceDays(1);
    reconcile(s, clock);
    expect(s.xp.today).toBe(0);
    expect(s.xp.total).toBe(10);
  });

  it("review sessions grant lifetime XP but not crowns", () => {
    const r = completeLesson(s, "review-x", { isReview: true }, clock);
    expect(r.gained).toBeGreaterThan(0);
    expect(s.xp.total).toBe(10);
    expect(s.completedLessons["review-x"]).toBeUndefined();
  });

  it("review XP does NOT count toward the daily goal or trigger the gem chest", () => {
    const before = s.gems;
    // Three review sessions = 30 XP, well past the 20 goal, yet none of it counts.
    const r1 = completeLesson(s, "review-a", { isReview: true }, clock);
    const r2 = completeLesson(s, "review-b", { isReview: true }, clock);
    const r3 = completeLesson(s, "review-c", { isReview: true }, clock);
    expect(r1.goalJustMet).toBe(false);
    expect(r2.goalJustMet).toBe(false);
    expect(r3.goalJustMet).toBe(false);
    expect(s.xp.today).toBe(0); // review never touches today's goal progress
    expect(s.gems).toBe(before); // no chest payout
    expect(s.streak.current).toBe(0); // and no streak from review
  });

  it("review does not block a later lesson from firing the goal chest", () => {
    const before = s.gems;
    completeLesson(s, "review-a", { isReview: true }, clock); // ignored for goal
    completeLesson(s, "u1-l1", {}, clock); // 10 today
    const r = completeLesson(s, "u1-l2", { perfect: true }, clock); // 25 -> crosses 20
    expect(r.goalJustMet).toBe(true);
    expect(s.gems).toBe(before + CONFIG.dailyGoalChestGems);
  });

  it("writes per-day XP into xpByDay for the heatmap (lessons and reviews)", () => {
    completeLesson(s, "u1-l1", {}, clock); // +10
    completeLesson(s, "rev", { isReview: true }, clock); // +10 (lifetime + heatmap)
    const today = clock.today(s.tz);
    expect(s.xpByDay[today]).toBe(20);
    clock.advanceDays(1);
    completeLesson(s, "u1-l2", { perfect: true }, clock); // +15 next day
    const tomorrow = clock.today(s.tz);
    expect(s.xpByDay[tomorrow]).toBe(15);
    expect(s.xpByDay[today]).toBe(20); // append-only, prior day untouched
  });

  it("failed attempts earn no XP and write nothing to xpByDay", () => {
    const r = completeLesson(s, "u1-l1", { failed: true }, clock);
    expect(r.failed).toBe(true);
    expect(r.gained).toBe(0);
    expect(s.xp.total).toBe(0);
    expect(Object.keys(s.xpByDay)).toHaveLength(0);
  });
});

describe("streak milestones", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
  });

  function studyConsecutiveDays(n: number) {
    for (let i = 0; i < n; i++) {
      completeLesson(s, `u1-l${i}`, {}, clock);
      clock.advanceDays(1);
    }
  }

  it("pays +50 gems once when the streak reaches 7 days", () => {
    s.dailyGoalXp = 999; // isolate: never trigger the daily-goal chest
    const before = s.gems;
    studyConsecutiveDays(6);
    expect(s.streak.current).toBe(6);
    expect(s.milestonesPaid["streak7"]).toBeUndefined();
    expect(s.gems).toBe(before);
    completeLesson(s, "u1-day7", {}, clock); // 7th consecutive day
    expect(s.streak.current).toBe(7);
    expect(s.gems).toBe(before + 50);
    expect(s.milestonesPaid["streak7"]).toBe(true);
  });

  it("pays each milestone only once even across more completions", () => {
    s.dailyGoalXp = 999;
    studyConsecutiveDays(7); // crosses 7-day, pays 50
    const afterSeven = s.gems;
    completeLesson(s, "u1-day8", {}, clock); // still day-8, no re-pay
    expect(s.gems).toBe(afterSeven);
    expect(s.milestonesPaid["streak7"]).toBe(true);
    expect(s.milestonesPaid["streak30"]).toBeUndefined();
  });

  it("pays +100 gems once when the streak reaches 30 days", () => {
    s.dailyGoalXp = 999;
    const before = s.gems;
    studyConsecutiveDays(30); // crosses both 7 and 30
    expect(s.streak.current).toBe(30);
    expect(s.gems).toBe(before + 50 + 100);
    expect(s.milestonesPaid["streak30"]).toBe(true);
  });
});

describe("SRS (SM-2)", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
  });

  it("schedules a correct item forward and a wrong item to tomorrow", () => {
    reviewLexeme(s, "salam", 5, clock);
    expect(s.lexemeStrength["salam"].interval).toBe(1);
    reviewLexeme(s, "çay", 2, clock); // failed
    expect(s.lexemeStrength["çay"].reps).toBe(0);
    expect(s.lexemeStrength["çay"].interval).toBe(1);
  });

  it("nothing is due immediately after review; becomes due when time passes", () => {
    reviewLexeme(s, "salam", 5, clock);
    expect(dueLexemes(s, 20, clock)).toEqual([]);
    clock.advanceDays(2);
    expect(dueLexemes(s, 20, clock)).toContain("salam");
  });

  it("repeated correct reviews grow the interval (6 on 2nd rep)", () => {
    reviewLexeme(s, "su", 5, clock); // interval 1
    clock.advanceDays(1);
    reviewLexeme(s, "su", 5, clock); // interval 6
    expect(s.lexemeStrength["su"].interval).toBe(6);
  });

  it("a word met in two lessons on one day still comes back tomorrow", () => {
    reviewLexeme(s, "salam", 5, clock);
    reviewLexeme(s, "salam", 5, clock); // the next lesson, the same day
    expect(s.lexemeStrength["salam"]).toMatchObject({ reps: 1, interval: 1 });
    expect(lexemeStats(s, clock).strong).toBe(0);
    clock.advanceDays(1);
    expect(dueLexemes(s, 20, clock)).toContain("salam");
  });

  it("a miss on the same day still counts", () => {
    reviewLexeme(s, "salam", 5, clock);
    reviewLexeme(s, "salam", 2, clock);
    expect(s.lexemeStrength["salam"]).toMatchObject({ reps: 0, lapses: 1 });
  });

  it("stats count learned/strong/due", () => {
    reviewLexeme(s, "a", 5, clock);
    reviewLexeme(s, "b", 5, clock);
    clock.advanceDays(1);
    reviewLexeme(s, "b", 5, clock); // b interval 6 -> strong
    const st = lexemeStats(s, clock);
    expect(st.learned).toBe(2);
    expect(st.strong).toBe(1);
  });

  it("a lapse soft-resets a mature interval via the multiplier, not to 1", () => {
    reviewLexeme(s, "söz", 5, clock); // reps1, interval 1
    clock.advanceDays(1);
    reviewLexeme(s, "söz", 5, clock); // reps2, interval 6
    clock.advanceDays(6);
    reviewLexeme(s, "söz", 5, clock); // reps3, interval round(6 * 2.8) = 17
    expect(s.lexemeStrength["söz"].interval).toBe(17);
    clock.advanceDays(17);
    reviewLexeme(s, "söz", 2, clock); // lapse: max(1, round(17*0.4)) = 7, NOT 1
    expect(s.lexemeStrength["söz"].interval).toBe(7);
    expect(s.lexemeStrength["söz"].reps).toBe(0);
    expect(s.lexemeStrength["söz"].lapses).toBe(1);
  });

  it("flags a leech after repeated lapses (lapses >= 4)", () => {
    for (let i = 0; i < 3; i++) reviewLexeme(s, "çətin", 2, clock);
    expect(s.lexemeStrength["çətin"].lapses).toBe(3);
    expect(isLeech(s.lexemeStrength["çətin"])).toBe(false);
    reviewLexeme(s, "çətin", 2, clock); // 4th lapse
    expect(s.lexemeStrength["çətin"].lapses).toBe(4);
    expect(isLeech(s.lexemeStrength["çətin"])).toBe(true);
    expect(lexemeStats(s, clock).leeches).toBe(1);
  });

  it("demotes a heavily-overdue word: no longer strong, counts as weak and due", () => {
    reviewLexeme(s, "güclü", 5, clock); // interval 1
    clock.advanceDays(1);
    reviewLexeme(s, "güclü", 5, clock); // interval 6 -> strong, due ~6 days out
    let st = lexemeStats(s, clock);
    expect(st.strong).toBe(1);
    expect(st.weak).toBe(0);
    // Abandon it: 13 days since last review > 2*interval(6)=12 -> weak/forgotten.
    clock.advanceDays(13);
    st = lexemeStats(s, clock);
    expect(st.strong).toBe(0); // frozen-high interval no longer reads as strong
    expect(st.weak).toBe(1);
    expect(st.due).toBe(1);
    expect(dueLexemes(s, 20, clock)).toContain("güclü");
  });
});

describe("course progress selector", () => {
  it("folds completion across all units (total/done/pct), dedupes screen math", () => {
    const clock = new MockClock();
    const s = freshState(clock);
    const units = [
      { lessons: [{ id: "u1-l1" }, { id: "u1-l2" }] },
      { lessons: [{ id: "u2-l1" }, { id: "u2-l2" }] },
    ];
    expect(courseProgress(s, units)).toEqual({ total: 4, done: 0, pct: 0 });
    completeLesson(s, "u1-l1", {}, clock);
    completeLesson(s, "u2-l1", {}, clock);
    expect(courseProgress(s, units)).toEqual({ total: 4, done: 2, pct: 50 });
    // Reviews never create crowns, so they don't move course progress.
    completeLesson(s, "u1-l1", { isReview: true }, clock);
    expect(courseProgress(s, units)).toEqual({ total: 4, done: 2, pct: 50 });
  });

  it("is empty-safe", () => {
    const s = freshState(new MockClock());
    expect(courseProgress(s, [])).toEqual({ total: 0, done: 0, pct: 0 });
  });
});

describe("timezone boundary (Asia/Baku, UTC+4)", () => {
  // A clock whose today() honors the tz argument — the real systemClock does this
  // via Intl; MockClock above ignores tz, so use a tz-aware one for the boundary.
  class TzClock implements Clock {
    t: number;
    constructor(iso: string) {
      this.t = Date.parse(iso);
    }
    now() {
      return this.t;
    }
    today(tz: string) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: tz || undefined,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date(this.t));
    }
  }

  it("a lesson finished just after UTC midnight lands on the Baku NEXT day", () => {
    // 2026-06-15 22:30 UTC = 2026-06-16 02:30 in Baku (UTC+4) -> Baku calendar day 06-16.
    const clock = new TzClock("2026-06-15T22:30:00Z");
    const s = freshState(clock);
    s.tz = "Asia/Baku";
    expect(clock.today(s.tz)).toBe("2026-06-16");
    completeLesson(s, "u1-l1", {}, clock);
    expect(s.xp.todayDate).toBe("2026-06-16");
    expect(s.xpByDay["2026-06-16"]).toBe(10);
    expect(s.xpByDay["2026-06-15"]).toBeUndefined(); // not the UTC day
    expect(s.streak.lastActiveDate).toBe("2026-06-16");
  });

  it("two lessons either side of UTC midnight but same Baku day count as one day", () => {
    const s = freshState(new (class implements Clock {
      now() {
        return 0;
      }
      today() {
        return "2026-06-16";
      }
    })());
    s.tz = "Asia/Baku";
    // 23:00 UTC (Baku 03:00, 06-16) then 01:00 UTC next clock-day (Baku 05:00, still 06-16)
    const c1 = new TzClock("2026-06-15T23:00:00Z");
    const c2 = new TzClock("2026-06-16T01:00:00Z");
    expect(c1.today(s.tz)).toBe("2026-06-16");
    expect(c2.today(s.tz)).toBe("2026-06-16");
    completeLesson(s, "u1-l1", {}, c1);
    completeLesson(s, "u1-l2", {}, c2);
    expect(s.streak.current).toBe(1); // same Baku day -> no double count
    expect(s.xpByDay["2026-06-16"]).toBe(20);
  });
});

describe("freeze shop", () => {
  it("buys a freeze up to the cap and deducts gems", () => {
    const clock = new MockClock();
    const s = freshState(clock);
    s.gems = 1000;
    s.streak.freezesAvailable = 1;
    expect(buyFreeze(s)).toBe(true);
    expect(s.streak.freezesAvailable).toBe(2);
    expect(buyFreeze(s)).toBe(false); // at cap
    expect(s.gems).toBe(1000 - CONFIG.freezeCostGems);
  });
});

describe("settings", () => {
  it("updateSetting flips a flag", () => {
    const s = freshState(new MockClock());
    expect(s.settings.soundEnabled).toBe(true);
    updateSetting(s, "soundEnabled", false);
    expect(s.settings.soundEnabled).toBe(false);
    updateSetting(s, "reduceMotion", true);
    expect(s.settings.reduceMotion).toBe(true);
  });
});

describe("streak repair (WF09 · AC2)", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
    s.streak.freezeEquipped = false; // isolate repair from freeze coverage
  });

  // Build a broken streak: study `len` consecutive days, then miss enough that
  // reconcile records the break. Returns the broken length recorded.
  function breakStreakOf(len: number, missDays = 3): number {
    for (let i = 0; i < len; i++) {
      completeLesson(s, `u1-l${i}`, {}, clock);
      clock.advanceDays(1);
    }
    expect(s.streak.current).toBe(len);
    clock.advanceDays(missDays); // gap past freeze coverage
    reconcile(s, clock); // observes the death → records lastStreak/brokenAt
    return len;
  }

  it("records a repairable break on reconcile (lastStreak + brokenAt), zeroes display", () => {
    breakStreakOf(5);
    expect(s.streak.current).toBe(0);
    expect(s.streak.lastStreak).toBe(5);
    expect(s.streak.brokenAt).toBe(clock.today(s.tz));
    expect(canRepairStreak(s, clock)).toBe(true);
  });

  it("prices the repair as min(cap, 20×days)", () => {
    expect(repairCostGems(5)).toBe(100);
    expect(repairCostGems(20)).toBe(300); // hits the cap exactly
    expect(repairCostGems(50)).toBe(CONFIG.repairMaxGems); // capped
    breakStreakOf(5);
    expect(repairOfferCost(s, clock)).toBe(100);
  });

  it("repair restores the previous streak, charges the scaled cost, anchors to today", () => {
    breakStreakOf(6);
    s.gems = 1000;
    const cost = repairOfferCost(s, clock);
    expect(cost).toBe(120);
    const before = s.gems;
    expect(repairStreak(s, clock)).toBe(true);
    expect(s.gems).toBe(before - cost);
    expect(s.streak.current).toBe(6);
    expect(s.streak.longest).toBeGreaterThanOrEqual(6);
    expect(s.streak.lastActiveDate).toBe(clock.today(s.tz));
    // A completion today continues (diff 0 → no double count), tomorrow extends.
    completeLesson(s, "u1-lx", {}, clock);
    expect(s.streak.current).toBe(6);
    clock.advanceDays(1);
    completeLesson(s, "u1-ly", {}, clock);
    expect(s.streak.current).toBe(7);
  });

  it("is single-fire: a second repair is impossible (bookkeeping cleared)", () => {
    breakStreakOf(4);
    s.gems = 1000;
    expect(repairStreak(s, clock)).toBe(true);
    expect(canRepairStreak(s, clock)).toBe(false); // offer consumed
    const afterFirst = s.gems;
    expect(repairStreak(s, clock)).toBe(false); // no double-charge, no double-restore
    expect(s.gems).toBe(afterFirst);
  });

  it("enforces the repair window: offerable the break day + next day, then lapses", () => {
    breakStreakOf(5); // brokenAt = today
    expect(canRepairStreak(s, clock)).toBe(true); // day 0
    clock.advanceDays(1);
    expect(canRepairStreak(s, clock)).toBe(true); // next day still inside the ~48h window
    clock.advanceDays(1); // now 2 days past the break — lapsed
    expect(canRepairStreak(s, clock)).toBe(false);
    expect(repairStreak(s, clock)).toBe(false);
  });

  it("refuses when the learner can't afford it (no partial charge)", () => {
    breakStreakOf(10); // cost 200
    s.gems = 50;
    const before = s.gems;
    expect(repairStreak(s, clock)).toBe(false);
    expect(s.gems).toBe(before);
    expect(s.streak.current).toBe(0);
  });

  it("dismiss clears the offer so it won't re-appear", () => {
    breakStreakOf(5);
    dismissRepair(s);
    expect(canRepairStreak(s, clock)).toBe(false);
    expect(s.streak.brokenAt ?? null).toBeNull();
  });

  it("resuming activity clears a stale break so no repair lingers", () => {
    breakStreakOf(5);
    expect(canRepairStreak(s, clock)).toBe(true);
    // The learner just studies again (a fresh streak of 1) — the old break is moot.
    completeLesson(s, "u1-resume", {}, clock);
    expect(s.streak.current).toBe(1);
    expect(canRepairStreak(s, clock)).toBe(false);
  });

  it("no break is recorded for a freeze-covered gap", () => {
    s.streak.freezeEquipped = true;
    s.streak.freezesAvailable = 1;
    completeLesson(s, "u1-l1", {}, clock);
    clock.advanceDays(1);
    completeLesson(s, "u1-l2", {}, clock); // streak 2
    clock.advanceDays(2); // exactly one missed day → freeze would cover on activity
    reconcile(s, clock);
    // reconcile mirrors advanceStreak: a single-day gap with a freeze shows alive,
    // so nothing is recorded as a repairable break.
    expect(s.streak.current).toBe(2);
    expect(canRepairStreak(s, clock)).toBe(false);
  });
});

describe("daily-quest wiring through completeLesson (WF09 · AC1/AC5)", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
    s.dailyGoalXp = 999; // isolate from the daily-goal chest
  });

  it("a lesson feeds LESSON XP into the volume quest", () => {
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    completeLesson(s, "u1-l1", {}, clock); // +10 XP
    expect(s.quests!.quests.find((q) => q.id === vol.id)!.progress).toBe(10);
  });

  it("review XP does NOT feed the volume quest (matches daily-goal semantics)", () => {
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    completeLesson(s, "rev", { isReview: true }, clock); // lifetime XP only
    expect(s.quests!.quests.find((q) => q.id === vol.id)!.progress).toBe(0);
  });

  it("a failed (out-of-hearts) lesson credits NOTHING — including quests", () => {
    const snapshot = JSON.stringify(s.quests);
    const r = completeLesson(s, "u1-l1", { failed: true }, clock);
    expect(r.failed).toBe(true);
    expect(JSON.stringify(s.quests)).toBe(snapshot); // quests untouched
  });

  it("a flawless lesson feeds the quality (flawless-lesson) quest", () => {
    const quality = s.quests!.quests.find((q) => q.kind === "quality")!;
    completeLesson(s, "u1-l1", { perfect: true }, clock);
    expect(s.quests!.quests.find((q) => q.id === quality.id)!.progress).toBe(1);
    // A non-perfect lesson does not advance it.
    completeLesson(s, "u1-l2", { perfect: false }, clock);
    expect(s.quests!.quests.find((q) => q.id === quality.id)!.progress).toBe(1);
  });

  it("review reps feed a review system quest via reviewLexeme (not the volume one)", () => {
    // Seed a review-bucket system quest.
    s.lexemeStrength["salam"] = { ef: 2.5, interval: 6, reps: 3, due: "2026-07-01", lastReview: "2026-06-25", lapses: 0 };
    s.quests = generateQuests(s, clock.today(s.tz));
    const review = s.quests!.quests.find((q) => q.id === "review_8" || q.id === "review_15");
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    if (!review) return;
    reviewLexeme(s, "salam", 5, clock);
    reviewLexeme(s, "çay", 5, clock);
    expect(s.quests!.quests.find((q) => q.id === review.id)!.progress).toBe(2);
    expect(s.quests!.quests.find((q) => q.id === vol.id)!.progress).toBe(0); // reviews ≠ volume XP
  });
});
