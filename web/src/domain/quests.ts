// quests.ts — PURE, seeded, Clock-injected daily-quest engine. No React, no
// storage, no direct clock reads. Everything a component needs (today's set,
// progress folding, claiming) is a pure function of ProgressState + an injectable
// Clock, so quest determinism and the midnight reset are fully unit-testable and a
// multi-day journey can be simulated exactly (mirrors progress.ts discipline).
//
// Design (WF09 "decisions already made"):
//   • Exactly 3 quests per local day, one per KIND (volume / quality / system).
//   • Deterministic from a date-seed (+ a stable learner-state gate for the system
//     bucket): the same day regenerates the same three quests. No server.
//   • Rewards: 5–15💎 each + a small "all three" bonus chest (20💎).
//   • Quests reset at local midnight. No streaks-of-quests (scope discipline).
//
// Progress is folded in from the SAME commit-mutators that already move the
// economy (completeLesson / reviewLexeme), via `recordQuestEvent`, so components
// never touch quest internals — they read the set and call `claimQuest`.
import type { DailyQuest, DailyQuests, ProgressState, QuestKind } from "./types";
import { hashSeed, makeRng } from "./generate";
// Clock is imported TYPE-ONLY (erased at runtime) so this module never creates a
// runtime import cycle with progress.ts — progress.ts folds quest events by
// importing recordQuestEvent from here, and a value-level back-import would loop.
// The default clock below duplicates systemClock's ~6 lines for that same reason.
import type { Clock } from "./progress";

// Local default clock (see note above): mirrors progress.ts `systemClock`. Kept
// private so quest fns can default `clock` without a runtime dep on progress.ts.
const defaultClock: Clock = {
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

// Per-quest gem payouts (5–15💎 band) + the "all three" bonus chest (20💎). All in
// one CONFIG block so tuning is a single edit, mirroring progress.ts CONFIG.
export const QUEST_CONFIG = {
  bonusGems: 20,
} as const;

// A quest template: the stable id (also the i18n key stem `quest_${id}_title`),
// its kind bucket, the goal count, and the gem reward. The live per-day quest
// (DailyQuest) is this template plus {progress, claimed}.
interface QuestTemplate {
  id: string;
  kind: QuestKind;
  target: number;
  reward: number;
}

// ---- quest pools, one array per kind ----
// The generator picks exactly one template per kind for the day (date-seeded), so
// a bucket's variants rotate day to day without ever mixing two of the same kind.
// Targets/rewards are the tuned values (WF09 tuning memo).
//
// SCOPE NOTE (WF09): every quest is credited ENTIRELY from the pure domain seams
// this stage owns — completeLesson (volume XP, flawless-lesson flag) and
// reviewLexeme (per-word SRS reps) — because the richer signals (exact accuracy %,
// the in-lesson correct-run count, "due queue emptied", "Words screen opened") live
// in LessonPlayer / App / Words, which are NOT owned here. Those variants (combo_8,
// clear_due, visit_words) are a documented follow-up needing a one-line hook in
// those files. The current pools stay honest: they only promise what the economy
// commit-path can actually observe.
const VOLUME_POOL: QuestTemplate[] = [
  { id: "earn_xp_20", kind: "volume", target: 20, reward: 10 }, // earn 20 XP in lessons
  { id: "earn_xp_30", kind: "volume", target: 30, reward: 15 }, // earn 30 XP in lessons
];
const QUALITY_POOL: QuestTemplate[] = [
  { id: "perfect_lesson", kind: "quality", target: 1, reward: 15 }, // finish 1 flawless lesson
  { id: "perfect_lesson_2", kind: "quality", target: 2, reward: 15 }, // finish 2 flawless lessons
];
// System nudges that only make sense once the learner has words to practice.
const SYSTEM_REVIEW_POOL: QuestTemplate[] = [
  { id: "review_8", kind: "system", target: 8, reward: 10 }, // practice 8 words
  { id: "review_15", kind: "system", target: 15, reward: 15 }, // practice 15 words
];
// Fallback for a learner with no words yet: a gentle "earn a bit" nudge that any
// first lesson satisfies (kept creditable from the same lesson-XP seam).
const SYSTEM_GENERIC_POOL: QuestTemplate[] = [
  { id: "first_steps_10", kind: "system", target: 10, reward: 5 }, // earn your first 10 XP
];

// Pick one template deterministically from a pool using the seeded RNG.
function pickOne(pool: QuestTemplate[], rng: () => number): QuestTemplate {
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

// Whether the learner currently has words available to review — decides which
// system sub-pool is offered so "clear your due queue" is never handed to someone
// with an empty queue. Captured once at generation time so the day's set is stable.
function hasReviewableWords(s: ProgressState): boolean {
  return Object.keys(s.lexemeStrength ?? {}).length > 0;
}

// Materialize the three quests for `date`. Deterministic: the date seeds the RNG so
// the same day always yields the same three templates; the learner-state gate only
// swaps the system SUB-pool (review vs generic), which is itself stable for the day.
export function generateQuests(s: ProgressState, date: string): DailyQuests {
  // Distinct sub-seeds per bucket so the three picks are independent (a shared
  // stream would correlate them). Seeded ONLY from the date (+ a bucket tag) so the
  // set never reshuffles mid-day as progress changes.
  const volume = pickOne(VOLUME_POOL, makeRng(hashSeed(`${date}:quest:volume`)));
  const quality = pickOne(QUALITY_POOL, makeRng(hashSeed(`${date}:quest:quality`)));
  const systemPool = hasReviewableWords(s) ? SYSTEM_REVIEW_POOL : SYSTEM_GENERIC_POOL;
  const system = pickOne(systemPool, makeRng(hashSeed(`${date}:quest:system`)));

  const toQuest = (tpl: QuestTemplate): DailyQuest => ({
    id: tpl.id,
    kind: tpl.kind,
    target: tpl.target,
    reward: tpl.reward,
    progress: 0,
    claimed: false,
  });

  return {
    date,
    quests: [toQuest(volume), toQuest(quality), toQuest(system)],
    bonusReward: QUEST_CONFIG.bonusGems,
    bonusClaimed: false,
  };
}

// Return today's quest set, (re)generating it when the stored set is missing or
// belongs to a previous local day. Pure: never mutates `s` — the caller commits the
// returned set (ensureQuests does the mutation for the commit path). Used by the UI
// to read the current set without a write.
export function todaysQuests(s: ProgressState, clock: Clock = defaultClock): DailyQuests {
  const today = clock.today(s.tz);
  const cur = s.quests;
  if (cur && cur.date === today) return cur;
  return generateQuests(s, today);
}

// Commit-path helper: ensure `s.quests` holds today's set, regenerating (and thus
// resetting progress/claims) on a new local day. Returns the live set. Idempotent
// within a day. Call at reconcile time and before folding any quest event.
export function ensureQuests(s: ProgressState, clock: Clock = defaultClock): DailyQuests {
  const today = clock.today(s.tz);
  if (!s.quests || s.quests.date !== today) {
    s.quests = generateQuests(s, today);
  }
  return s.quests;
}

// ---- progress events ----
// A typed union of the signals that move quests, ALL fired from the pure domain
// seams (completeLesson / reviewLexeme) so components never touch quest internals:
//   • xp           — lesson XP earned (volume quests + the generic first-XP nudge)
//   • lessonPerfect — a flawless lesson just finished (quality quests)
//   • reviewWord    — one word got an SRS rep (the practice-count system quests)
export type QuestEvent =
  | { type: "xp"; amount: number }
  | { type: "lessonPerfect" }
  | { type: "reviewWord"; count: number };

// XP-driven quest ids (volume bucket + the generic first-XP system fallback).
const XP_QUEST_IDS = new Set(["earn_xp_20", "earn_xp_30", "first_steps_10"]);
// Flawless-lesson quest ids (quality bucket) with their target counts.
const PERFECT_QUEST_IDS = new Set(["perfect_lesson", "perfect_lesson_2"]);
// Per-word-review quest ids (system bucket).
const REVIEW_QUEST_IDS = new Set(["review_8", "review_15"]);

// Fold a bump into a single quest, capping at target and never regressing (a claimed
// quest is frozen). Returns true when progress actually advanced.
function bump(q: DailyQuest, next: number): boolean {
  if (q.claimed) return false;
  const capped = Math.min(q.target, Math.max(q.progress, next));
  if (capped === q.progress) return false;
  q.progress = capped;
  return true;
}

// Apply one quest event to today's set (materializing the day first). Mutates `s`
// (called inside a commit-mutator). No rewards are paid here — progress only; the
// learner CLAIMS the gems explicitly (the reward beat) via claimQuest.
export function recordQuestEvent(s: ProgressState, ev: QuestEvent, clock: Clock = defaultClock): void {
  const set = ensureQuests(s, clock);
  for (const q of set.quests) {
    switch (ev.type) {
      case "xp":
        if (XP_QUEST_IDS.has(q.id)) bump(q, q.progress + ev.amount);
        break;
      case "lessonPerfect":
        // Each flawless lesson advances the quality quest by one (target 1 or 2).
        if (PERFECT_QUEST_IDS.has(q.id)) bump(q, q.progress + 1);
        break;
      case "reviewWord":
        if (REVIEW_QUEST_IDS.has(q.id)) bump(q, q.progress + ev.count);
        break;
    }
  }
}

// A quest is claimable when its progress has reached target and it hasn't paid yet.
export const isQuestComplete = (q: DailyQuest): boolean => q.progress >= q.target;
export const isQuestClaimable = (q: DailyQuest): boolean => isQuestComplete(q) && !q.claimed;

// Claim ONE quest's reward. Idempotent: pays exactly once (a second call returns 0
// and banks nothing). Returns the gems paid (0 when not claimable). Mutates `s`.
export function claimQuest(s: ProgressState, questId: string, clock: Clock = defaultClock): number {
  const set = ensureQuests(s, clock);
  const q = set.quests.find((x) => x.id === questId);
  if (!q || !isQuestClaimable(q)) return 0;
  q.claimed = true;
  s.gems += q.reward;
  return q.reward;
}

// All three quests claimed → the bonus chest is available. Kept separate from the
// per-quest claim so the "all done" beat is its own explicit reward.
export const allQuestsClaimed = (set: DailyQuests): boolean =>
  set.quests.length > 0 && set.quests.every((q) => q.claimed);
export const isBonusClaimable = (set: DailyQuests): boolean =>
  allQuestsClaimed(set) && !set.bonusClaimed;

// Claim the "all three" bonus chest. Idempotent (pays once). Returns gems paid.
export function claimQuestBonus(s: ProgressState, clock: Clock = defaultClock): number {
  const set = ensureQuests(s, clock);
  if (!isBonusClaimable(set)) return 0;
  set.bonusClaimed = true;
  s.gems += set.bonusReward;
  return set.bonusReward;
}

// Count of quests fully done (progress-complete, regardless of claim) — for the
// card's "2/3" header and the all-done celebration trigger.
export const questsCompletedCount = (set: DailyQuests): number =>
  set.quests.filter(isQuestComplete).length;
