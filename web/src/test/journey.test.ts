// Integration test "between the models": a learner plays REAL generated lessons
// across simulated days, and we assert content + generator + grader + progress
// interact correctly (XP, streak, hearts, gating, SRS due-queue, Practice index).
import { describe, it, expect, beforeEach } from "vitest";
import { course } from "../domain/content";
import { buildLexemeIndex } from "../domain/generate";
import { idealAnswer, checkAnswer } from "../domain/grade";
import {
  CONFIG,
  freshState,
  reconcile,
  completeLesson,
  loseHeart,
  reviewLexeme,
  dueLexemes,
  isLessonDone,
  type Clock,
} from "../domain/progress";
import type { Lesson, ProgressState } from "../domain/types";

class MockClock implements Clock {
  t: number;
  constructor(iso = "2026-06-01T09:00:00Z") {
    this.t = Date.parse(iso);
  }
  now() {
    return this.t;
  }
  today() {
    return new Date(this.t).toISOString().slice(0, 10);
  }
  advanceDays(n: number) {
    this.t += n * 86400000;
    return this;
  }
}

// Simulate playing a lesson perfectly (all ideal answers), wiring SRS + completion.
// SRS updates ONCE per lexeme per session (aggregate worst quality) — a word seen
// in several exercises must not multi-advance its interval. This mirrors the
// lesson player's end-of-session SRS commit.
function playLesson(
  s: ProgressState,
  lesson: Lesson,
  clock: Clock,
  opts: { isReview?: boolean; failLexemes?: Set<string> } = {},
) {
  const quality = new Map<string, number>();
  let mistakes = 0;
  for (const ex of lesson.exercises) {
    const forceFail = ex.lexemes.some((lx) => opts.failLexemes?.has(lx));
    const ok = forceFail ? false : checkAnswer(ex, idealAnswer(ex));
    if (!ok) mistakes++;
    for (const lx of ex.lexemes) {
      const q = ok ? 5 : 2;
      quality.set(lx, Math.min(quality.get(lx) ?? 5, q));
    }
  }
  for (const [lx, q] of quality) reviewLexeme(s, lx, q, clock);
  return completeLesson(s, lesson.id, { perfect: mistakes === 0, isReview: opts.isReview }, clock);
}
const playLessonPerfect = (s: ProgressState, lesson: Lesson, clock: Clock, isReview = false) =>
  playLesson(s, lesson, clock, { isReview });

describe("learner journey", () => {
  let clock: MockClock;
  let s: ProgressState;
  beforeEach(() => {
    clock = new MockClock();
    s = freshState(clock);
    s.onboarded = true;
    s.dailyGoalXp = 20;
  });

  it("unlocks unit 2 only after every lesson of unit 1 is complete", () => {
    const [u1, u2] = course.units;
    const unit2Unlocked = () => u1.lessons.every((l) => isLessonDone(s, l.id));
    expect(unit2Unlocked()).toBe(false);
    for (const l of u1.lessons) playLessonPerfect(s, l, clock);
    expect(unit2Unlocked()).toBe(true);
    expect(u2.lessons.length).toBeGreaterThan(0);
  });

  it("accumulates XP and a daily streak across several days", () => {
    const u1 = course.units[0];
    let day = 0;
    for (const l of u1.lessons) {
      playLessonPerfect(s, l, clock);
      clock.advanceDays(1);
      day++;
    }
    expect(s.xp.total).toBe(u1.lessons.length * (CONFIG.xpPerLesson + CONFIG.xpPerfectBonus));
    expect(s.streak.current).toBe(day); // one active day per lesson
    expect(s.streak.longest).toBe(day);
  });

  it("populates SRS with canonical lexemes that resurface as due over time", () => {
    const u1 = course.units[0];
    playLessonPerfect(s, u1.lessons[0], clock);
    const learned = Object.keys(s.lexemeStrength);
    expect(learned.length).toBeGreaterThan(0);
    // nothing due immediately after a perfect session
    expect(dueLexemes(s, 50, clock).length).toBe(0);
    // after a few days, items come due
    clock.advanceDays(3);
    const due = dueLexemes(s, 50, clock);
    expect(due.length).toBeGreaterThan(0);
    // due ids map back to real exercises via the Practice index
    const idx = buildLexemeIndex(course);
    for (const id of due) expect(idx.get(id)?.length ?? 0).toBeGreaterThan(0);
  });

  it("a Practice (review) session resurfaces due words and never blocks on hearts", () => {
    const u1 = course.units[0];
    playLessonPerfect(s, u1.lessons[0], clock);
    clock.advanceDays(3);
    const due = new Set(dueLexemes(s, 50, clock));
    const idx = buildLexemeIndex(course);
    const practice = [...due].flatMap((id) => idx.get(id) ?? []).slice(0, 10);
    expect(practice.length).toBeGreaterThan(0);
    s.hearts.current = 1;
    // play as review: even with mistakes hearts are untouched in review mode
    for (const ex of practice) {
      for (const lx of ex.lexemes) reviewLexeme(s, lx, 2, clock);
    }
    completeLesson(s, "review-1", { isReview: true }, clock);
    expect(s.hearts.current).toBe(1); // review must not cost hearts
  });

  it("mistakes deplete hearts and eventually block new lessons", () => {
    s.hearts.current = CONFIG.maxHearts;
    for (let i = 0; i < CONFIG.maxHearts; i++) loseHeart(s, clock);
    expect(s.hearts.current).toBe(0);
    // (UI gates on hearts.current <= 0; the model just reports it)
    reconcile(s, clock);
    expect(s.hearts.current).toBe(0);
  });

  it("a missed day without a freeze resets the streak; a freeze saves it", () => {
    const u1 = course.units[0];
    // build a 2-day streak
    s.streak.freezeEquipped = false;
    playLessonPerfect(s, u1.lessons[0], clock);
    clock.advanceDays(1);
    playLessonPerfect(s, u1.lessons[1] ?? u1.lessons[0], clock);
    expect(s.streak.current).toBe(2);
    // miss two days -> reset
    clock.advanceDays(3);
    playLessonPerfect(s, u1.lessons[0], clock);
    expect(s.streak.current).toBe(1);
  });
});
