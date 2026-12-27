import { describe, expect, it } from "vitest";
import { merge } from "./merge";
import { toContent } from "./cloudState";
import { addDays, buyFreeze, completeLesson, freshState, reconcile, repairStreak, reviewLexeme, type Clock } from "./progress";
import { claimQuest } from "./quests";
import { checkAchievements } from "./achievements";
import type { Content, ProgressState } from "./types";

const day = (date: string): Clock => ({ now: () => Date.parse(date + "T12:00Z"), today: () => date });
const D = "2030-03-10";
const clone = (s: ProgressState) => structuredClone(s);
const content = (s: ProgressState): Content => toContent(s);

function start(date = D): ProgressState {
  const s = freshState(day(date));
  s.tz = "UTC";
  s.onboarded = true;
  return s;
}

function play(s: ProgressState, lesson: string, date = D): ProgressState {
  const next = clone(s);
  reconcile(next, day(date));
  completeLesson(next, lesson, { perfect: true }, day(date));
  reviewLexeme(next, `word-${lesson}`, 5, day(date));
  checkAchievements(next, {}, day(date));
  return next;
}

// What device `local` holds after merging `remote` against `base`.
const join = (local: ProgressState, remote: ProgressState, base: ProgressState | null) =>
  merge(local, content(remote), base && content(base));

// A deterministic pile of histories for the property tests.
function random(seed: number): () => number {
  let x = seed;
  return () => (x = (x * 48271) % 2147483647) / 2147483647;
}
function history(seed: number, from = start()): ProgressState {
  const rnd = random(seed);
  let s = from;
  let date = D;
  for (let i = 0; i < 8; i++) {
    date = addDays(date, Math.floor(rnd() * 3));
    s = play(s, `l${Math.floor(rnd() * 6)}`, date);
    claimQuest(s, s.quests!.quests[Math.floor(rnd() * 3)].id, day(date));
    if (rnd() > 0.7) buyFreeze(s);
  }
  return s;
}
const SEEDS = [1, 7, 42, 99, 1234, 5000, 31337];

describe("merge properties", () => {
  it("merge(x, x, x) = x, with and without a base", () => {
    for (const seed of SEEDS) {
      const x = history(seed);
      expect(join(x, x, x)).toEqual(x);
      expect(join(x, x, null)).toEqual(x);
    }
  });

  it("no change on one side returns the other", () => {
    for (const seed of SEEDS) {
      const base = history(seed);
      const changed = history(seed + 1, base);
      expect(content(join(changed, base, base))).toEqual(content(changed));
      expect(content(join(base, changed, base))).toEqual(content(changed));
    }
  });

  it("merging the result again does not count twice", () => {
    for (const seed of SEEDS) {
      const base = history(seed);
      const a = history(seed + 1, base);
      const b = history(seed + 2, base);
      const once = join(a, b, base);
      expect(content(join(once, once, once))).toEqual(content(once));
      expect(content(join(once, b, b))).toEqual(content(once));
      expect(content(join(once, once, null))).toEqual(content(once));
    }
  });

  it("is JSON-safe and keeps the streak and counters sane", () => {
    for (const seed of SEEDS) {
      const base = history(seed);
      const merged = join(history(seed + 3, base), history(seed + 4, base), base);
      expect(JSON.parse(JSON.stringify(merged))).toEqual(merged);
      expect(merged.streak.longest).toBeGreaterThanOrEqual(merged.streak.current);
      expect(merged.gems).toBeGreaterThanOrEqual(0);
      expect(merged.streak.freezesAvailable).toBeLessThanOrEqual(2);
      expect(merged.quests!.quests.map((q) => q.kind)).toEqual(["volume", "quality", "system"]);
    }
  });
});

describe("merge of two devices", () => {
  it("keeps both lessons and sums XP once", () => {
    const base = play(start(), "l0");
    const a = play(base, "l1");
    const b = play(base, "l2");
    const m = join(a, b, base);
    expect(m.completedLessons).toEqual({ l0: 1, l1: 1, l2: 1 });
    expect(m.xp.total).toBe(base.xp.total + 30);
    expect(m.xp.today).toBe(45);
    expect(m.xpByDay[D]).toBe(45);
    expect(Object.keys(m.lexemeStrength).sort()).toEqual(["word-l0", "word-l1", "word-l2"]);
  });

  it("sums identical changes made independently", () => {
    const base = start();
    const m = join(play(base, "l1"), play(base, "l1"), base);
    expect(m.completedLessons.l1).toBe(2);
    expect(m.xp.total).toBe(30);
  });

  it("takes the larger counters when there is no base", () => {
    const a = play(play(start(), "l1"), "l1");
    const b = play(play(play(start(), "l1"), "l2"), "l3");
    const m = join(a, b, null);
    expect(m.completedLessons).toEqual({ l1: 2, l2: 1, l3: 1 });
    expect(m.xp.total).toBe(45);
    expect(m.lexemeStrength["word-l3"]).toBeDefined();
  });

  it("lets a new device take the account, keeping its own settings", () => {
    const account = play(start(), "l1");
    const device = freshState(day(D));
    device.theme = "dark";
    device.fromLang = "en";
    const m = merge(device, { ...content(account), fromLang: "ru" }, null);
    expect(content(m)).toEqual(content(account));
    expect(m.theme).toBe("dark");
    expect(m.fromLang).toBe("ru");
  });

  it("never takes device-local fields from the account", () => {
    const base = start();
    const local = clone(base);
    local.settings.soundEnabled = false;
    const m = merge(local, { ...content(play(base, "l1")), fromLang: "ru" }, content(base));
    expect(m.settings.soundEnabled).toBe(false);
    expect(m.fromLang).toBe("en");
  });

  it("propagates a reset", () => {
    const base = play(play(start(), "l1"), "l2");
    base.testedOutSections = [0];
    const fresh = freshState(day(D));
    const cleared = join(base, fresh, base);
    expect(content(cleared)).toEqual(content(fresh));
    expect(content(join(fresh, base, base))).toEqual(content(fresh));
  });

  it("propagates a reset to a device that only rolled over to a new day", () => {
    const base = play(start(), "l1");
    const later = addDays(D, 5);
    const idle = reconcile(clone(base), day(later));
    const reset = freshState(day(later));
    const m = join(idle, reset, base);
    expect(m.streak).toMatchObject({ current: 0, longest: 0, lastActiveDate: null });
    expect(m.streak.brokenAt).toBeUndefined();
    expect(m.completedLessons).toEqual({});
    expect(m.xp.total).toBe(0);
  });

  it("keeps a freeze bought on one device while the other played", () => {
    const base = start();
    const bought = clone(base);
    expect(buyFreeze(bought)).toBe(true);
    const played = play(base, "l1");
    for (const m of [join(bought, played, base), join(played, bought, base)]) {
      expect(m.streak.freezesAvailable).toBe(2);
      expect(m.gems).toBe(bought.gems + (played.gems - base.gems));
      expect(m.streak.current).toBe(1);
    }
  });

  it("keeps a repaired streak", () => {
    const base = play(play(start(), "l1"), "l2", addDays(D, 1));
    const later = addDays(D, 4);
    const broken = reconcile(clone(base), day(later));
    const repaired = clone(broken);
    expect(repairStreak(repaired, day(later))).toBe(true);
    const m = join(broken, repaired, base);
    expect(m.streak.current).toBe(2);
    expect(m.streak.brokenAt).toBeNull();
  });
});

describe("merge of streaks", () => {
  const streak = (current: number, last: string | null, longest = current) => {
    const s = start();
    s.streak = { ...s.streak, current, longest, lastActiveDate: last };
    return s;
  };

  it("joins runs that continue each other", () => {
    const base = streak(5, "2030-03-01");
    const a = streak(7, "2030-03-03");
    const b = streak(1, "2030-03-04");
    expect(join(a, b, base).streak).toMatchObject({ current: 8, longest: 8, lastActiveDate: "2030-03-04" });
    expect(join(b, a, base).streak.current).toBe(8);
  });

  it("does not join runs with a missed day between them", () => {
    const base = streak(5, "2030-03-01");
    const m = join(streak(7, "2030-03-03"), streak(1, "2030-03-05"), base);
    expect(m.streak).toMatchObject({ current: 1, longest: 7, lastActiveDate: "2030-03-05" });
  });

  it("gives a dead streak nothing", () => {
    const base = streak(5, "2030-03-01");
    const m = join(streak(7, "2030-03-03"), streak(0, "2030-03-04", 5), base);
    expect(m.streak.current).toBe(0);
  });

  it("joins without a base too", () => {
    const m = join(streak(3, "2030-03-03"), streak(1, "2030-03-04"), null);
    expect(m.streak.current).toBe(4);
  });
});

describe("merge of other fields", () => {
  it("unites achievements and milestones", () => {
    const base = start();
    const a = clone(base);
    a.achievements = { x: { unlockedAt: "2030-03-02", seen: false } };
    a.milestonesPaid = { streak7: true };
    const b = clone(base);
    b.achievements = { x: { unlockedAt: "2030-03-01", seen: true } };
    b.milestonesPaid = { streak30: true };
    const m = join(a, b, base);
    expect(m.achievements.x).toEqual({ unlockedAt: "2030-03-01", seen: true });
    expect(m.milestonesPaid).toEqual({ streak7: true, streak30: true });
  });

  it("keeps the later review of a word, the local one on a tie", () => {
    const base = start();
    const a = clone(base);
    reviewLexeme(a, "w", 5, day(D));
    const b = clone(base);
    reviewLexeme(b, "w", 1, day(addDays(D, 1)));
    expect(join(a, b, base).lexemeStrength.w.lapses).toBe(1);
    const c = clone(base);
    reviewLexeme(c, "w", 1, day(D));
    expect(join(a, c, base).lexemeStrength.w.lapses).toBe(0);
  });

  it("keeps unknown fields, preferring local", () => {
    const base = start();
    const extra = (s: ProgressState, v: number) => Object.assign(clone(s), { extra: v });
    expect(join(extra(base, 1), extra(base, 2), base)).toMatchObject({ extra: 1 });
    expect(join(base, extra(base, 2), null)).toMatchObject({ extra: 2 });
    expect(join(base, extra(base, 2), base)).toMatchObject({ extra: 2 });
  });

  it("claims of the same quest set combine", () => {
    const base = start();
    const a = clone(base);
    a.quests!.quests[0].progress = 5;
    const b = clone(base);
    b.quests!.quests[0].claimed = true;
    b.quests!.quests[1].progress = 1;
    const q = join(a, b, base).quests!.quests;
    expect(q[0]).toMatchObject({ progress: 5, claimed: true });
    expect(q[1].progress).toBe(1);
  });
});
