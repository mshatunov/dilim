import { describe, it, expect, beforeEach } from "vitest";
import {
  generateQuests,
  todaysQuests,
  ensureQuests,
  recordQuestEvent,
  claimQuest,
  claimQuestBonus,
  isQuestClaimable,
  isBonusClaimable,
  allQuestsClaimed,
  questsCompletedCount,
  QUEST_CONFIG,
} from "./quests";
import { freshState, type Clock } from "./progress";
import type { ProgressState } from "./types";

// Tz-aware controllable clock (mirrors progress.test.ts) so the midnight reset can
// be exercised across a real IANA zone boundary.
class TzClock implements Clock {
  t: number;
  constructor(iso = "2026-06-01T08:00:00Z") {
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
  advanceMs(ms: number) {
    this.t += ms;
    return this;
  }
  advanceDays(n: number) {
    this.t += n * 86400000;
    return this;
  }
}

describe("quest generation — determinism (AC1)", () => {
  let s: ProgressState;
  beforeEach(() => {
    s = freshState(new TzClock());
  });

  it("produces exactly 3 quests, one per kind", () => {
    const set = generateQuests(s, "2026-06-15");
    expect(set.quests).toHaveLength(3);
    expect(set.quests.map((q) => q.kind).sort()).toEqual(["quality", "system", "volume"]);
    expect(set.bonusReward).toBe(QUEST_CONFIG.bonusGems);
  });

  it("same day + same state → identical quest ids (deterministic, no RNG leak)", () => {
    const a = generateQuests(s, "2026-06-15");
    const b = generateQuests(s, "2026-06-15");
    expect(a.quests.map((q) => q.id)).toEqual(b.quests.map((q) => q.id));
  });

  it("different days generally rotate the set (not frozen to one pick)", () => {
    // Across a week at least one bucket should differ — proves the date seeds it.
    const ids = new Set<string>();
    for (let d = 10; d <= 20; d++) {
      const set = generateQuests(s, `2026-06-${d}`);
      ids.add(set.quests.map((q) => q.id).join("|"));
    }
    expect(ids.size).toBeGreaterThan(1);
  });

  it("rewards are all in the 5–15 gem band", () => {
    for (let d = 10; d <= 25; d++) {
      for (const q of generateQuests(s, `2026-06-${d}`).quests) {
        expect(q.reward).toBeGreaterThanOrEqual(5);
        expect(q.reward).toBeLessThanOrEqual(15);
      }
    }
  });

  it("offers a review nudge only when the learner has words, else a generic one", () => {
    // No lexemes → the system quest must be the generic first-XP nudge (never a
    // 'practice N words' quest handed to a learner with no words yet).
    const generic = generateQuests(s, "2026-06-15").quests.find((q) => q.kind === "system");
    expect(generic?.id).toBe("first_steps_10");
    // With a learned word, the review sub-pool is eligible.
    s.lexemeStrength["salam"] = { ef: 2.5, interval: 6, reps: 3, due: "2026-06-20", lastReview: "2026-06-14", lapses: 0 };
    const withWords = generateQuests(s, "2026-06-15").quests.find((q) => q.kind === "system");
    expect(["review_8", "review_15"]).toContain(withWords?.id);
  });
});

describe("quest progress + claim (AC1 idempotency)", () => {
  let clock: TzClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new TzClock();
    s = freshState(clock);
    // Force a known set: earn_xp_20 (volume), and whatever quality/system fell out.
    s.quests = generateQuests(s, clock.today(s.tz));
  });

  it("xp events accumulate toward the volume quest and cap at target", () => {
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    recordQuestEvent(s, { type: "xp", amount: 5 }, clock);
    recordQuestEvent(s, { type: "xp", amount: 5 }, clock);
    const after = s.quests!.quests.find((q) => q.id === vol.id)!;
    expect(after.progress).toBe(10);
    // Overshoot caps at target.
    recordQuestEvent(s, { type: "xp", amount: 999 }, clock);
    expect(s.quests!.quests.find((q) => q.id === vol.id)!.progress).toBe(vol.target);
    expect(isQuestClaimable(s.quests!.quests.find((q) => q.id === vol.id)!)).toBe(true);
  });

  it("claim pays the reward exactly once (idempotent)", () => {
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    recordQuestEvent(s, { type: "xp", amount: vol.target }, clock);
    const before = s.gems;
    const paid1 = claimQuest(s, vol.id, clock);
    expect(paid1).toBe(vol.reward);
    expect(s.gems).toBe(before + vol.reward);
    // Second claim pays nothing and doesn't touch gems.
    const paid2 = claimQuest(s, vol.id, clock);
    expect(paid2).toBe(0);
    expect(s.gems).toBe(before + vol.reward);
  });

  it("cannot claim before the quest is complete", () => {
    const vol = s.quests!.quests.find((q) => q.kind === "volume")!;
    recordQuestEvent(s, { type: "xp", amount: 1 }, clock);
    expect(claimQuest(s, vol.id, clock)).toBe(0);
    expect(isQuestClaimable(s.quests!.quests.find((q) => q.id === vol.id)!)).toBe(false);
  });

  it("review-word reps accumulate toward a review quest and cap at target", () => {
    // Force a review-bucket system quest by seeding a learned word, then regenerate.
    s.lexemeStrength["salam"] = { ef: 2.5, interval: 6, reps: 3, due: "2026-06-20", lastReview: "2026-06-14", lapses: 0 };
    s.quests = generateQuests(s, clock.today(s.tz));
    const q = s.quests.quests.find((x) => x.id === "review_8" || x.id === "review_15");
    if (!q) return;
    for (let i = 0; i < q.target; i++) recordQuestEvent(s, { type: "reviewWord", count: 1 }, clock);
    expect(s.quests.quests.find((x) => x.id === q.id)!.progress).toBe(q.target);
    // Overshoot caps.
    recordQuestEvent(s, { type: "reviewWord", count: 5 }, clock);
    expect(s.quests.quests.find((x) => x.id === q.id)!.progress).toBe(q.target);
  });

  it("a flawless lesson advances the quality quest by one per event", () => {
    const q = s.quests!.quests.find((x) => x.kind === "quality")!;
    recordQuestEvent(s, { type: "lessonPerfect" }, clock);
    expect(s.quests!.quests.find((x) => x.id === q.id)!.progress).toBe(1);
    if (q.target >= 2) {
      recordQuestEvent(s, { type: "lessonPerfect" }, clock);
      expect(isQuestClaimable(s.quests!.quests.find((x) => x.id === q.id)!)).toBe(true);
    }
  });
});

describe("all-three bonus chest", () => {
  let clock: TzClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new TzClock();
    s = freshState(clock);
    s.quests = generateQuests(s, clock.today(s.tz));
  });

  // Complete + claim every quest by directly maxing progress (kind-agnostic).
  function completeAndClaimAll() {
    for (const q of s.quests!.quests) {
      q.progress = q.target;
      claimQuest(s, q.id, clock);
    }
  }

  it("bonus becomes claimable only after all three are claimed, and pays once", () => {
    expect(isBonusClaimable(s.quests!)).toBe(false);
    completeAndClaimAll();
    expect(allQuestsClaimed(s.quests!)).toBe(true);
    expect(isBonusClaimable(s.quests!)).toBe(true);
    const before = s.gems;
    const paid = claimQuestBonus(s, clock);
    expect(paid).toBe(QUEST_CONFIG.bonusGems);
    expect(s.gems).toBe(before + QUEST_CONFIG.bonusGems);
    // Idempotent.
    expect(claimQuestBonus(s, clock)).toBe(0);
    expect(s.gems).toBe(before + QUEST_CONFIG.bonusGems);
  });

  it("questsCompletedCount tracks progress-complete quests", () => {
    expect(questsCompletedCount(s.quests!)).toBe(0);
    s.quests!.quests[0].progress = s.quests!.quests[0].target;
    expect(questsCompletedCount(s.quests!)).toBe(1);
  });
});

describe("midnight reset across a timezone boundary (AC1)", () => {
  it("regenerates the set + resets progress/claims on a new local day", () => {
    // Asia/Baku (UTC+4). Start at 2026-06-15 (Baku) and make progress.
    const clock = new TzClock("2026-06-15T10:00:00Z");
    const s = freshState(clock);
    s.tz = "Asia/Baku";
    ensureQuests(s, clock);
    const day1 = s.quests!.date;
    // Bank some progress + claim one quest on day 1.
    for (const q of s.quests!.quests) q.progress = q.target;
    const firstId = s.quests!.quests[0].id;
    claimQuest(s, firstId, clock);
    expect(s.quests!.quests[0].claimed).toBe(true);

    // Advance to the next Baku day; the reset happens on ensure/todaysQuests.
    clock.advanceDays(1);
    const set2 = ensureQuests(s, clock);
    expect(set2.date).not.toBe(day1);
    // A brand-new set: progress + claims are back to zero.
    expect(set2.quests.every((q) => q.progress === 0)).toBe(true);
    expect(set2.quests.every((q) => !q.claimed)).toBe(true);
    expect(set2.bonusClaimed).toBe(false);
  });

  it("two times either side of UTC midnight but the SAME Baku day keep one set", () => {
    // 2026-06-15 22:30 UTC = 2026-06-16 02:30 Baku; +2h still 06-16 Baku.
    const clock = new TzClock("2026-06-15T22:30:00Z");
    const s = freshState(clock);
    s.tz = "Asia/Baku";
    const set1 = ensureQuests(s, clock);
    set1.quests[0].progress = set1.quests[0].target;
    clock.advanceMs(2 * 3600000); // cross UTC midnight, still same Baku day
    const set2 = ensureQuests(s, clock);
    expect(set2.date).toBe(set1.date); // same day → same set, progress preserved
    expect(set2.quests[0].progress).toBe(set2.quests[0].target);
  });

  it("todaysQuests reads without mutating; ensureQuests commits the day", () => {
    const clock = new TzClock("2026-06-15T10:00:00Z");
    const s = freshState(clock);
    s.quests = undefined; // simulate a pre-materialization read
    const read = todaysQuests(s, clock);
    expect(read.quests).toHaveLength(3);
    expect(s.quests).toBeUndefined(); // todaysQuests did NOT write
    const committed = ensureQuests(s, clock);
    expect(committed.date).toBe(clock.today(s.tz)); // ensure DID write + returns it
    expect(s.quests).toBe(committed); // and stored it on state
  });
});
