// progress.ts — PURE progress model. No React, no localStorage, no direct clock
// reads (uses an injectable Clock), so every transition is unit-testable and
// multi-day journeys can be simulated deterministically.
import type { ProgressState, LessonResult, LexemeId, LexemeRecord } from "./types";
import { ensureQuests, recordQuestEvent } from "./quests";

export const CONFIG = {
  maxHearts: 5,
  heartRegenMs: 30 * 60 * 1000,
  heartRefillGems: 120,
  xpPerLesson: 10,
  xpPerfectBonus: 5,
  // Option set + xp only — display labels live in i18n (`goal_${id}` via t()),
  // so the domain owns the economy and never carries presentation strings.
  dailyGoalOptions: [
    { id: "casual", xp: 10 },
    { id: "regular", xp: 20 },
    { id: "serious", xp: 30 },
    { id: "intense", xp: 50 },
  ],
  defaultGoalXp: 20,
  maxFreezes: 2,
  freezeCostGems: 200,
  startGems: 200,
  dailyGoalChestGems: 20,
  // Streak-milestone gem payouts, paid once each (tracked in milestonesPaid).
  streakMilestones: [
    { days: 7, key: "streak7", gems: 50 },
    { days: 30, key: "streak30", gems: 100 },
  ],
  // SRS leech threshold + soft-overdue/lapse tuning (adjustable).
  leechLapses: 4,
  lapseMultiplier: 0.4,
  // ---- streak repair (WF09) ----
  // After a break a freeze didn't cover, ONE repair may be bought within this many
  // hours of the break, restoring the previous streak length. Cost scales with the
  // lost length: min(cap, perDay × days). A sink for gem-whales AND a rage-quit
  // rescue — the single highest-retention economy feature the app lacked.
  repairWindowHours: 48,
  repairPerDayGems: 20,
  repairMaxGems: 300,
} as const;

// Gem cost to repair a broken streak of `lostDays`: min(cap, perDay × days). Pure
// so the offer surface and repairStreak() price it identically.
export function repairCostGems(lostDays: number): number {
  return Math.min(CONFIG.repairMaxGems, CONFIG.repairPerDayGems * Math.max(0, lostDays));
}

export interface Clock {
  now(): number;
  today(tz: string): string; // YYYY-MM-DD in tz
}

export const systemClock: Clock = {
  now: () => Date.now(),
  today: (tz) => {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: tz || undefined,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  },
};

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00Z") - Date.parse(a + "T00:00Z")) / 86400000);
}
export function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Brand-new users only: seed the teaching language from the browser so the
// largest A1-Azerbaijani audience (Russian speakers) starts in RU with zero taps.
// migrate() never overrides a returning user's stored choice (see storage.ts).
function detectFromLang(): "en" | "ru" {
  try {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    if (langs?.some((l) => /^(ru|az|be|kk|ky|uk|hy)\b/i.test(l))) return "ru";
  } catch {
    /* SSR / no navigator — fall through to English */
  }
  return "en";
}

export function freshState(clock: Clock = systemClock): ProgressState {
  let tz = "UTC";
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    /* keep UTC */
  }
  const s: ProgressState = {
    schemaVersion: 6,
    courseId: "az-en",
    tz,
    onboarded: false,
    fromLang: detectFromLang(),
    theme: "system",
    xp: { total: 0, today: 0, todayDate: clock.today(tz) },
    dailyGoalXp: CONFIG.defaultGoalXp,
    streak: { current: 0, longest: 0, lastActiveDate: null, freezesAvailable: 1, freezeEquipped: true },
    hearts: { current: CONFIG.maxHearts, max: CONFIG.maxHearts, lastRefillTs: clock.now() },
    gems: CONFIG.startGems,
    completedLessons: {},
    lexemeStrength: {},
    settings: { soundEnabled: true, reduceMotion: false },
    achievements: {},
    xpByDay: {},
    tutorialSeen: false,
    milestonesPaid: {},
  };
  // Materialize today's quest set so a fresh session opens with quests present.
  ensureQuests(s, clock);
  return s;
}

export function updateSetting<K extends keyof ProgressState["settings"]>(
  s: ProgressState,
  key: K,
  value: ProgressState["settings"][K],
): void {
  s.settings[key] = value;
}

// Fold elapsed time into hearts, roll over "today" XP, show a broken streak honestly.
export function reconcile(s: ProgressState, clock: Clock = systemClock): ProgressState {
  syncHearts(s, clock);
  const today = clock.today(s.tz);
  if (s.xp.todayDate !== today) {
    s.xp.today = 0;
    s.xp.todayDate = today;
  }
  const st = s.streak;
  if (st.lastActiveDate) {
    const diff = daysBetween(st.lastActiveDate, today);
    // Only DISPLAY a dead streak; never consume freezes here (consumed on activity).
    // Mirror advanceStreak: a single freeze covers exactly one missed day, so the
    // streak survives only when exactly one day was missed (diff === 2) with a
    // freeze available; any larger gap shows as dead.
    if (diff >= 2 && !(st.freezeEquipped && diff === 2 && st.freezesAvailable >= 1)) {
      // Record a repairable break ONCE, the first time we observe a live streak die
      // (before we zero the display). `lastStreak` = the length that was lost;
      // `brokenAt` = the local day the break was first seen (the 48h window anchor).
      // Guarded so a later reconcile the same broken period doesn't re-anchor.
      if (st.current >= 1 && st.brokenAt == null) {
        st.lastStreak = st.current;
        st.brokenAt = today;
      }
      st.current = 0;
    }
  }
  // Roll the daily-quest set over at the local-day boundary (regenerates the three
  // quests + resets progress/claims). Idempotent within a day.
  ensureQuests(s, clock);
  return s;
}

// ---- streak repair (WF09) ----
// Whether a one-time repair is currently offerable: a break was recorded, it's
// within the repair window, and there is a positive length to restore. The window
// is measured in LOCAL CALENDAR DAYS from `brokenAt` (both `brokenAt` and today are
// `clock.today(tz)` local date-strings) so it's timezone-consistent — a 48h window
// is "the break's day or the next day" (day-diff ≤ 1). Using local dates avoids the
// UTC-instant vs local-date mismatch a raw ms diff against `now()` would introduce.
// Pure — the offer surface and repairStreak() agree on eligibility via this.
const REPAIR_WINDOW_DAYS = Math.round(CONFIG.repairWindowHours / 24); // 48h → 2 days span (diff ≤ 1)
export function canRepairStreak(s: ProgressState, clock: Clock = systemClock): boolean {
  const st = s.streak;
  if (st.brokenAt == null || !st.lastStreak || st.lastStreak < 1) return false;
  const dayDiff = daysBetween(st.brokenAt, clock.today(s.tz));
  return dayDiff >= 0 && dayDiff <= REPAIR_WINDOW_DAYS - 1;
}

// The gem price of the current repair offer (0 when none is offerable). Derived
// from the lost length so the UI and the charge stay in lockstep.
export function repairOfferCost(s: ProgressState, clock: Clock = systemClock): number {
  return canRepairStreak(s, clock) ? repairCostGems(s.streak.lastStreak ?? 0) : 0;
}

// Buy the streak repair: charge the scaled gem cost and restore the previous streak
// length, anchored to today so the next day's activity continues it. Idempotent &
// single-fire — clears the break bookkeeping so a second call can't re-repair, and
// impossible to fire outside the window / without funds. Returns true on success.
export function repairStreak(s: ProgressState, clock: Clock = systemClock): boolean {
  if (!canRepairStreak(s, clock)) return false;
  const st = s.streak;
  const lost = st.lastStreak ?? 0;
  const cost = repairCostGems(lost);
  if (s.gems < cost) return false;
  s.gems -= cost;
  st.current = lost;
  st.longest = Math.max(st.longest, lost);
  // Anchor the restored streak to today so a completion today counts as "already
  // active" (diff 0) and tomorrow's continues it — the learner is made whole.
  st.lastActiveDate = clock.today(s.tz);
  // Consume the offer so it can never fire twice.
  st.brokenAt = null;
  st.lastStreak = undefined;
  return true;
}

// Dismiss a repair offer without buying (learner tapped "no thanks" or the window
// lapsed). Clears the bookkeeping so the interstitial won't re-appear.
export function dismissRepair(s: ProgressState): void {
  s.streak.brokenAt = null;
  s.streak.lastStreak = undefined;
}

// ---- hearts ----
export function syncHearts(s: ProgressState, clock: Clock = systemClock): ProgressState {
  const now = clock.now();
  const h = s.hearts;
  if (h.current >= h.max) {
    h.lastRefillTs = now;
    return s;
  }
  const gained = Math.floor((now - h.lastRefillTs) / CONFIG.heartRegenMs);
  if (gained > 0) {
    h.current = Math.min(h.max, h.current + gained);
    if (h.current >= h.max) h.lastRefillTs = now;
    else h.lastRefillTs += gained * CONFIG.heartRegenMs;
  }
  return s;
}
export function loseHeart(s: ProgressState, clock: Clock = systemClock): number {
  syncHearts(s, clock);
  const h = s.hearts;
  if (h.current === h.max) h.lastRefillTs = clock.now();
  h.current = Math.max(0, h.current - 1);
  return h.current;
}
export function timeToNextHeartMs(s: ProgressState, clock: Clock = systemClock): number {
  const h = s.hearts;
  if (h.current >= h.max) return 0;
  return CONFIG.heartRegenMs - ((clock.now() - h.lastRefillTs) % CONFIG.heartRegenMs);
}
export function refillHeartsWithGems(s: ProgressState, clock: Clock = systemClock): boolean {
  if (s.gems < CONFIG.heartRefillGems) return false;
  s.gems -= CONFIG.heartRefillGems;
  s.hearts.current = s.hearts.max;
  s.hearts.lastRefillTs = clock.now();
  return true;
}
export function refillHeartsFree(s: ProgressState, clock: Clock = systemClock): void {
  s.hearts.current = s.hearts.max;
  s.hearts.lastRefillTs = clock.now();
}

// ---- XP / streak / completion ----
export function completeLesson(
  s: ProgressState,
  lessonId: string,
  opts: { perfect?: boolean; isReview?: boolean; failed?: boolean } = {},
  clock: Clock = systemClock,
): LessonResult & { failed?: boolean } {
  const today = clock.today(s.tz);
  // A failed attempt (ran out of hearts) earns no XP, no crown, no streak,
  // and no daily-goal chest — it must not count as progress (incl. quests).
  if (opts.failed) {
    return { gained: 0, goalJustMet: false, streak: s.streak.current, crowns: s.completedLessons[lessonId] || 0, failed: true };
  }
  const gained = CONFIG.xpPerLesson + (opts.perfect ? CONFIG.xpPerfectBonus : 0);
  // Lifetime XP and the per-day heatmap count ALL completions, including reviews.
  s.xp.total += gained;
  s.xpByDay[today] = (s.xpByDay[today] || 0) + gained;

  // Quality daily-quest ("flawless lesson") is credited for BOTH lessons and reviews:
  // a mistake-free run is worth celebrating regardless of the crown/goal economy.
  if (opts.perfect) recordQuestEvent(s, { type: "lessonPerfect" }, clock);

  // Review XP must NOT touch the daily goal/chest, crown, streak — OR the volume
  // quest: a Practice session resurfaces already-learned words, so it stays a
  // lifetime-XP rep only. (Its per-word reps DO feed the review quest via reviewLexeme.)
  if (opts.isReview) {
    return { gained, goalJustMet: false, streak: s.streak.current, crowns: s.completedLessons[lessonId] || 0 };
  }

  if (s.xp.todayDate !== today) {
    s.xp.today = 0;
    s.xp.todayDate = today;
  }
  const wasGoalMet = s.xp.today >= s.dailyGoalXp;
  s.xp.today += gained;
  const goalJustMet = !wasGoalMet && s.xp.today >= s.dailyGoalXp;
  if (goalJustMet) s.gems += CONFIG.dailyGoalChestGems;

  s.completedLessons[lessonId] = (s.completedLessons[lessonId] || 0) + 1;
  // Volume daily-quest ("Earn N XP") tracks LESSON XP only — same semantics as the
  // daily goal — so it can't be farmed by infinite hearts-free Practice reps.
  recordQuestEvent(s, { type: "xp", amount: gained }, clock);
  const freezeConsumed = advanceStreak(s, today);
  payStreakMilestones(s);
  return { gained, goalJustMet, streak: s.streak.current, crowns: s.completedLessons[lessonId] || 0, freezeConsumed };
}

// One-time gem payout when the live streak first reaches a milestone (7 / 30 days).
// Idempotent: each milestone key is recorded in milestonesPaid so it never re-pays.
function payStreakMilestones(s: ProgressState): void {
  for (const m of CONFIG.streakMilestones) {
    if (s.streak.current >= m.days && !s.milestonesPaid[m.key]) {
      s.gems += m.gems;
      s.milestonesPaid[m.key] = true;
    }
  }
}

// Returns true when a freeze was just consumed to bridge a missed day (so the
// completion screen can surface the "Streak saved! ❄️" interstitial).
function advanceStreak(s: ProgressState, today: string): boolean {
  const st = s.streak;
  let freezeConsumed = false;
  if (!st.lastActiveDate) {
    st.current = 1;
  } else {
    const diff = daysBetween(st.lastActiveDate, today);
    if (diff === 0) {
      /* already counted today */
    } else if (diff === 1) {
      st.current += 1;
    } else {
      const gap = diff - 1;
      // One freeze covers exactly ONE missed day — freezes are NOT pooled to
      // bridge a multi-day gap, so the streak breaks if the gap exceeds one day.
      if (st.freezeEquipped && gap === 1 && st.freezesAvailable >= 1) {
        st.freezesAvailable -= 1;
        st.current += 1;
        freezeConsumed = true;
      } else {
        st.current = 1;
      }
      // A real gap on THIS completion means the learner just restarted (or bridged)
      // — any older repairable break is now moot, so clear it so no stale offer
      // lingers. (A repair itself anchors lastActiveDate to today → diff 0 here.)
      st.brokenAt = null;
      st.lastStreak = undefined;
    }
  }
  st.lastActiveDate = today;
  st.longest = Math.max(st.longest, st.current);
  return freezeConsumed;
}

// ---- SRS (SM-2 lite). `id` MUST be canonical (see canonicalLexeme). ----
export function reviewLexeme(s: ProgressState, id: LexemeId, quality: number, clock: Clock = systemClock): void {
  const today = clock.today(s.tz);
  let lex = s.lexemeStrength[id];
  if (!lex) lex = s.lexemeStrength[id] = { ef: 2.5, interval: 0, reps: 0, due: today, lastReview: today, lapses: 0 };
  // The same word in two lessons on one day is one review: counting both sent a word met
  // an hour ago six days away and called it strong.
  if (quality >= 3 && lex.reps > 0 && lex.lastReview === today) {
    recordQuestEvent(s, { type: "reviewWord", count: 1 }, clock);
    return;
  }
  // SM-2: update the easiness factor FIRST, then derive the new interval from the
  // updated EF (canonical ordering — using the stale EF over-lengthens intervals).
  lex.ef = Math.max(1.3, lex.ef + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02)));
  if (quality < 3) {
    // Lapse: count it (drives leech detection) and soft-reset the interval with a
    // multiplier instead of dumping a mature word all the way back to 1 day.
    lex.lapses += 1;
    lex.reps = 0;
    lex.interval = Math.max(1, Math.round(lex.interval * CONFIG.lapseMultiplier));
  } else {
    lex.reps += 1;
    if (lex.reps === 1) lex.interval = 1;
    else if (lex.reps === 2) lex.interval = 6;
    else lex.interval = Math.round(lex.interval * lex.ef);
  }
  lex.due = addDays(today, lex.interval);
  lex.lastReview = today;
  // System daily-quest ("practice N words"): every SRS rep counts one word toward
  // the review quest. Credited here (the single seam all review/lesson flushes pass
  // through) so no component needs to know about quests — the honest reading is
  // "each rep reviews that word", whether it surfaced in Practice or a lesson.
  recordQuestEvent(s, { type: "reviewWord", count: 1 }, clock);
}

// A word is "weak" when it's heavily overdue relative to its own interval — a long
// gap since the last review means the learner has likely forgotten it, so a record
// frozen at an optimistic high interval should not read as strong on return.
function isWeak(lex: LexemeRecord, today: string): boolean {
  return daysBetween(lex.lastReview, today) > 2 * lex.interval;
}
// A leech is a word the learner has lapsed on repeatedly — surface it for targeted
// review instead of letting it ping-pong forever at a short interval.
export const isLeech = (lex: LexemeRecord): boolean => (lex.lapses || 0) >= CONFIG.leechLapses;
export function dueLexemes(s: ProgressState, limit = 20, clock: Clock = systemClock): LexemeId[] {
  const today = clock.today(s.tz);
  const due: { id: LexemeId; overdue: number; ef: number }[] = [];
  for (const [id, lex] of Object.entries(s.lexemeStrength)) {
    // Due when the scheduled date has passed OR the word is heavily overdue
    // (soft-decay: a long gap means it's probably forgotten, so resurface it).
    if (lex.due <= today || isWeak(lex, today)) {
      due.push({ id, overdue: daysBetween(lex.due, today), ef: lex.ef });
    }
  }
  due.sort((a, b) => b.overdue - a.overdue || a.ef - b.ef);
  return due.slice(0, limit).map((d) => d.id);
}
export function lexemeStats(s: ProgressState, clock: Clock = systemClock) {
  const vals = Object.values(s.lexemeStrength);
  const today = clock.today(s.tz);
  return {
    learned: vals.length,
    // A heavily-overdue word is no longer "strong" even if its frozen interval is high.
    strong: vals.filter((l) => l.interval >= 6 && !isWeak(l, today)).length,
    due: vals.filter((l) => l.due <= today || isWeak(l, today)).length,
    weak: vals.filter((l) => isWeak(l, today)).length,
    leeches: vals.filter((l) => isLeech(l)).length,
  };
}

// ---- gating ----
export const isLessonDone = (s: ProgressState, id: string): boolean => (s.completedLessons[id] || 0) > 0;
export const crowns = (s: ProgressState, id: string): number => s.completedLessons[id] || 0;

// Unlocking is DERIVED from completion (never stored), so it can't desync.
export function isUnitUnlocked(
  s: ProgressState,
  units: { lessons: { id: string }[] }[],
  unitIndex: number,
): boolean {
  if (unitIndex <= 0) return true;
  return units[unitIndex - 1].lessons.every((l) => isLessonDone(s, l.id));
}
export function isLessonUnlocked(
  s: ProgressState,
  unit: { lessons: { id: string }[] },
  lessonIndex: number,
): boolean {
  if (lessonIndex <= 0) return true;
  return isLessonDone(s, unit.lessons[lessonIndex - 1].id);
}
export function unitProgress(s: ProgressState, unit: { lessons: { id: string }[] }) {
  const done = unit.lessons.filter((l) => isLessonDone(s, l.id)).length;
  const total = unit.lessons.length;
  return { done, total, pct: total ? Math.round((done / total) * 100) : 0 };
}
// Whole-course completion across all units — single source of truth so Profile and
// ProgressMap don't reimplement (and drift on) the same fold.
export function courseProgress(s: ProgressState, units: { lessons: { id: string }[] }[]) {
  const total = units.reduce((a, u) => a + u.lessons.length, 0);
  const done = units.reduce((a, u) => a + u.lessons.filter((l) => isLessonDone(s, l.id)).length, 0);
  return { total, done, pct: total ? Math.round((done / total) * 100) : 0 };
}
export function setDailyGoal(s: ProgressState, xp: number): void {
  s.dailyGoalXp = xp;
}
export function buyFreeze(s: ProgressState): boolean {
  const st = s.streak;
  if (s.gems < CONFIG.freezeCostGems || st.freezesAvailable >= CONFIG.maxFreezes) return false;
  s.gems -= CONFIG.freezeCostGems;
  st.freezesAvailable += 1;
  st.freezeEquipped = true;
  return true;
}
