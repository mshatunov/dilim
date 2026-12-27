import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { loadProgress, saveProgress, clearProgress } from "./storage";
import { freshState, dueLexemes, systemClock } from "../domain/progress";
import { generateQuests } from "../domain/quests";

beforeEach(() => localStorage.clear());
const KEY = "dilim.progress.v1";

// Local "today" per the real system clock — used to build a fixture that reconcile()
// treats as already-current (quest set already for today) so no re-materialize write
// fires. Kept dynamic because the suite runs on the wall clock.
const TODAY = systemClock.today("UTC");

// A complete, valid current-schema (v6) blob other tests can spread + corrupt. Its
// streak is anchored to TODAY (no repairable break) and it carries today's quest set
// so a plain load neither records a break nor regenerates quests.
function validBlob() {
  const base = {
    schemaVersion: 6,
    courseId: "az-en",
    tz: "UTC",
    onboarded: true,
    fromLang: "en",
    theme: "system",
    xp: { total: 30, today: 0, todayDate: TODAY },
    dailyGoalXp: 20,
    streak: { current: 1, longest: 1, lastActiveDate: TODAY, freezesAvailable: 1, freezeEquipped: true },
    hearts: { current: 5, max: 5, lastRefillTs: 0 },
    gems: 200,
    completedLessons: { "u1-l1": 1 },
    lexemeStrength: {},
    settings: { soundEnabled: true, reduceMotion: false },
    achievements: {},
    xpByDay: {},
    tutorialSeen: true,
    milestonesPaid: {},
  };
  return { ...base, quests: generateQuests(base as never, TODAY) };
}

describe("loadProgress", () => {
  it("returns a fresh state when empty", () => {
    expect(loadProgress().schemaVersion).toBeGreaterThanOrEqual(1);
  });
  it("round-trips a valid saved state", () => {
    const s = loadProgress();
    s.xp.total = 42;
    saveProgress(s);
    expect(loadProgress().xp.total).toBe(42);
  });
  it("resets on an old/partial schema (missing hearts)", () => {
    localStorage.setItem(KEY, JSON.stringify({ schemaVersion: 0, courseId: "az-en" }));
    expect(loadProgress().hearts.current).toBeGreaterThan(0);
  });
  it("resets on invalid JSON", () => {
    localStorage.setItem(KEY, "{bad json");
    expect(loadProgress().schemaVersion).toBeGreaterThanOrEqual(1);
  });
  it("resets when the stored value is not an object", () => {
    localStorage.setItem(KEY, '"hi"');
    expect(loadProgress().schemaVersion).toBeGreaterThanOrEqual(1);
  });

  it("migrates a valid v1 blob: backfills settings + achievements + fromLang + v4 fields, bumps to current", () => {
    const v1 = {
      schemaVersion: 1,
      courseId: "az-en",
      tz: "UTC",
      onboarded: true,
      theme: "system",
      xp: { total: 30, today: 0, todayDate: "2026-06-28" },
      dailyGoalXp: 20,
      streak: { current: 1, longest: 1, lastActiveDate: "2026-06-28", freezesAvailable: 1, freezeEquipped: true },
      hearts: { current: 5, max: 5, lastRefillTs: 0 },
      gems: 200,
      completedLessons: { "u1-l1": 1 },
      lexemeStrength: {},
      // NOTE: no settings, no achievements (v1), no v4 fields
    };
    localStorage.setItem(KEY, JSON.stringify(v1));
    const loaded = loadProgress();
    expect(loaded.schemaVersion).toBe(6);
    expect(loaded.settings).toEqual({ soundEnabled: true, reduceMotion: false });
    expect(loaded.achievements).toEqual({});
    expect(loaded.fromLang).toBe("en"); // existing users keep English
    expect(loaded.xpByDay).toEqual({}); // v4 backfill
    expect(loaded.tutorialSeen).toBe(false); // v4 backfill
    expect(loaded.milestonesPaid).toEqual({}); // v4 backfill
    expect(loaded.quests?.quests).toHaveLength(3); // v6: today's quest set materialized
    expect(loaded.xp.total).toBe(30); // existing data preserved
    expect(loaded.completedLessons["u1-l1"]).toBe(1);
  });

  it("migrates a v2 blob (settings+achievements, no fromLang) → fromLang 'en', current schemaVersion", () => {
    const v2 = {
      schemaVersion: 2,
      courseId: "az-en",
      tz: "UTC",
      onboarded: true,
      theme: "system",
      xp: { total: 10, today: 0, todayDate: "2026-06-28" },
      dailyGoalXp: 20,
      streak: { current: 0, longest: 0, lastActiveDate: null, freezesAvailable: 1, freezeEquipped: true },
      hearts: { current: 5, max: 5, lastRefillTs: 0 },
      gems: 100,
      completedLessons: {},
      lexemeStrength: {},
      settings: { soundEnabled: true, reduceMotion: false },
      achievements: {},
      // NOTE: no fromLang (added v3), no v4 fields
    };
    localStorage.setItem(KEY, JSON.stringify(v2));
    const loaded = loadProgress();
    expect(loaded.fromLang).toBe("en");
    expect(loaded.schemaVersion).toBe(6);
    expect(loaded.xpByDay).toEqual({});
  });

  it("backfills missing settings on a high-schemaVersion blob (intermediate field stripped)", () => {
    const blob = validBlob() as Partial<ReturnType<typeof validBlob>>;
    delete blob.settings; // hand-edited / external writer dropped it
    localStorage.setItem(KEY, JSON.stringify(blob));
    const loaded = loadProgress();
    expect(loaded.settings).toEqual({ soundEnabled: true, reduceMotion: false });
  });

  it("preserves history when a single nested leaf is missing (deep-merge, not wipe)", () => {
    const blob = validBlob();
    blob.xp.total = 777;
    delete (blob.streak as { longest?: number }).longest; // one missing backfillable scalar
    localStorage.setItem(KEY, JSON.stringify(blob));
    const loaded = loadProgress();
    expect(loaded.xp.total).toBe(777); // NOT reset to fresh
    expect(loaded.completedLessons["u1-l1"]).toBe(1);
    expect(loaded.streak.longest).toBe(0); // backfilled from fresh default
  });

  it("coerces an out-of-union fromLang/theme to safe defaults", () => {
    const blob = { ...validBlob(), fromLang: "de", theme: "neon" };
    localStorage.setItem(KEY, JSON.stringify(blob));
    const loaded = loadProgress();
    expect(loaded.fromLang).toBe("en");
    expect(loaded.theme).toBe("system");
  });

  it("backfills theme when absent", () => {
    const blob = validBlob() as Partial<ReturnType<typeof validBlob>>;
    delete blob.theme;
    localStorage.setItem(KEY, JSON.stringify(blob));
    expect(loadProgress().theme).toBe("system");
  });

  it("defaults lapses on a well-formed SRS record that lacks it", () => {
    const blob = validBlob();
    blob.lexemeStrength = {
      salam: { ef: 2.5, interval: 6, reps: 3, due: "2026-07-01", lastReview: "2026-06-25" },
    } as never;
    localStorage.setItem(KEY, JSON.stringify(blob));
    const loaded = loadProgress();
    expect(loaded.lexemeStrength.salam.lapses).toBe(0);
  });

  it("drops a malformed nested SRS record so dueLexemes does not throw (shallow guard would pass it)", () => {
    const blob = validBlob();
    // Each record passes a shallow object check but is semantically corrupt:
    //  - salam.due is null (NaN overdue → poisons the Practice queue)
    //  - hello is not an object at all
    //  - good is a valid record and must survive
    blob.lexemeStrength = {
      salam: { due: null },
      hello: 42,
      good: { ef: 2.5, interval: 6, reps: 3, due: "2026-07-01", lastReview: "2026-06-25", lapses: 1 },
    } as never;
    localStorage.setItem(KEY, JSON.stringify(blob));
    const s = loadProgress(); // must not throw
    expect(() => dueLexemes(s, 20)).not.toThrow();
    expect(s.lexemeStrength.salam).toBeUndefined();
    expect((s.lexemeStrength as Record<string, unknown>).hello).toBeUndefined();
    expect(s.lexemeStrength.good).toBeDefined();
    expect(s.lexemeStrength.good.lapses).toBe(1);
  });

  it("persists the upgraded blob once when the schemaVersion advances", () => {
    const v3 = { ...validBlob(), schemaVersion: 3 } as Partial<ReturnType<typeof validBlob>>;
    delete v3.xpByDay;
    delete v3.tutorialSeen;
    delete v3.milestonesPaid;
    localStorage.setItem(KEY, JSON.stringify(v3));
    loadProgress();
    // Re-read raw storage: the bumped version + backfilled fields are written back.
    const persisted = JSON.parse(localStorage.getItem(KEY)!);
    expect(persisted.schemaVersion).toBe(6);
    expect(persisted.xpByDay).toEqual({});
    expect(persisted.tutorialSeen).toBe(false);
  });

  it("migrates a v4 blob to current (bumps version; placement fields stay absent = true-beginner)", () => {
    const v4 = { ...validBlob(), schemaVersion: 4 } as Partial<ReturnType<typeof validBlob>>;
    localStorage.setItem(KEY, JSON.stringify(v4));
    const loaded = loadProgress();
    expect(loaded.schemaVersion).toBe(6);
    // v5 fields are OPTIONAL — an old save never took placement, so both stay
    // undefined and the domain reads them defensively (?? []/?? 0).
    expect(loaded.testedOutSections).toBeUndefined();
    expect(loaded.placement ?? null).toBeNull();
    // Existing crowns/data are preserved untouched.
    expect(loaded.completedLessons["u1-l1"]).toBe(1);
  });

  it("migrates a v5 blob to v6 (materializes quests; streak-repair fields stay absent)", () => {
    const v5 = { ...validBlob(), schemaVersion: 5 } as Partial<ReturnType<typeof validBlob>>;
    delete v5.quests; // a real v5 save had no quest set
    localStorage.setItem(KEY, JSON.stringify(v5));
    const loaded = loadProgress();
    expect(loaded.schemaVersion).toBe(6);
    // v6 fields are OPTIONAL: quests are materialized on load (today's set), and a
    // save with a live current-day streak has no repairable break recorded.
    expect(loaded.quests?.quests).toHaveLength(3);
    expect(loaded.quests?.date).toBe(TODAY);
    expect(loaded.streak.brokenAt ?? null).toBeNull();
    expect(loaded.streak.lastStreak ?? null).toBeNull();
    expect(loaded.completedLessons["u1-l1"]).toBe(1);
  });

  it("does not rewrite storage when the blob is already current (no version bump)", () => {
    localStorage.setItem(KEY, JSON.stringify(validBlob()));
    // Spy on the live localStorage object (the test shim is a plain object, not
    // a Storage instance, so Storage.prototype spying would miss it).
    const setSpy = vi.spyOn(localStorage, "setItem");
    loadProgress();
    expect(setSpy).not.toHaveBeenCalled();
    setSpy.mockRestore();
  });
});

describe("saveProgress", () => {
  afterEach(() => vi.restoreAllMocks());

  it("returns true on a normal write", () => {
    expect(saveProgress(freshState())).toBe(true);
  });

  it("returns false (without throwing) when setItem throws a quota error", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    let result: boolean | undefined;
    expect(() => {
      result = saveProgress(freshState());
    }).not.toThrow();
    expect(result).toBe(false);
  });

  it("a write that throws leaves the prior load path returning a valid state", () => {
    vi.spyOn(localStorage, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    expect(saveProgress(freshState())).toBe(false);
    expect(loadProgress().schemaVersion).toBeGreaterThanOrEqual(1); // still usable
  });
});

describe("clearProgress", () => {
  it("removes the saved blob so the next load is a fresh state", () => {
    const s = loadProgress();
    s.xp.total = 99;
    saveProgress(s);
    clearProgress();
    const fresh = freshState();
    const after = loadProgress();
    expect(after.xp.total).toBe(0);
    expect(after.completedLessons).toEqual({});
    expect(after.schemaVersion).toBe(fresh.schemaVersion);
  });
});
