// Domain types — static content + learner progress.
// Content is immutable authored data; progress is the mutable per-user blob.
import type { FromLang } from "./i18n";

export type Lang = "az" | "en" | "ru";

// Canonical lexeme identity — fixes the v1 İ/I + case-sensitivity bug.
export type LexemeId = string;
export const canonicalLexeme = (raw: string): LexemeId =>
  raw.toLocaleLowerCase("az-AZ").trim().replace(/\s+/g, " ");

export interface VocabItem {
  az: string;
  en: string; // English gloss
  ru: string; // Russian gloss
  emoji?: string;
  // Other correct meanings a learner may type.
  alt?: string[];
  // Optional SRS-key override to disambiguate homonyms (e.g. "yemək" = food vs
  // to-eat) without changing the displayed/spoken form. Defaults to az.
  lex?: string;
  // Optional prerecorded native-audio clip URL. When present, the Speaker path
  // prefers an <audio> element over TTS. Infra-only; no recordings shipped yet.
  audioUrl?: string;
}

export interface UnitDef {
  id: string;
  title: string; // Azerbaijani
  subtitle: string; // English
  subtitleRu: string; // Russian
  icon: string;
  grammar: string; // English
  grammarRu: string; // Russian
  vocab: VocabItem[];
  phrases: { az: string; en: string; ru: string; audioUrl?: string }[];
}

// ---- Exercises: discriminated union on `type` ----
export interface ExerciseBase {
  id: string; // stable: `${lessonId}-ex${n}`
  instruction: string;
  lexemes: LexemeId[]; // canonical words this exercise trains (for SRS, incl. phrase constituents)
}

export interface SelectImageExercise extends ExerciseBase {
  type: "select_image";
  prompt: string; // English
  promptAz: string;
  audio: string;
  choices: { id: string; emoji: string; label: string }[];
  correctId: string;
}
export interface MultipleChoiceExercise extends ExerciseBase {
  type: "multiple_choice";
  prompt: string;
  audio: string | null;
  choices: string[];
  correct: string;
}
export interface MatchPairsExercise extends ExerciseBase {
  type: "match_pairs";
  // `en` is the gloss column — it holds the active communication-language gloss
  // (English or Russian), filled by generate.ts. Field name kept for stability.
  pairs: { id: string; az: string; en: string }[];
  // Pre-shuffled render columns, computed deterministically in generate.ts (seeded
  // from the exercise id) so the renderer never calls Math.random (CONTRACT §5/§7-F7).
  // Optional: older cached courses lack it — ExerciseView falls back to a seeded
  // shuffle of `pairs` when absent.
  columns?: {
    az: { key: string; text: string; side: "az" | "en" }[];
    en: { key: string; text: string; side: "az" | "en" }[];
  };
}
export interface ListenChooseExercise extends ExerciseBase {
  type: "listen_choose";
  audio: string;
  choices: string[];
  correct: string;
  gloss: string;
}
export interface TranslateExercise extends ExerciseBase {
  type: "translate";
  direction: "az2en" | "en2az";
  prompt: string;
  audio: string | null;
  answerLang: Lang;
  wordBank: string[];
  accepted: string[]; // canonicalized accepted answers
  display?: string; // original AZ orthography/case, for the answer reveal
}
export interface ArrangeExercise extends ExerciseBase {
  type: "arrange";
  prompt: string;
  audio: string;
  tiles: string[];
  correctOrder: string[];
  accepted: string[]; // canonicalized valid orderings
  display?: string; // original AZ orthography/case, for the answer reveal
  // Dictation flavor: hear the AZ phrase, assemble AZ tiles (reuses arrange
  // grading). When true, `audio` plays the AZ phrase the learner transcribes.
  dictation?: boolean;
}
export interface TypeAnswerExercise extends ExerciseBase {
  type: "type_answer";
  direction: "az2en" | "en2az";
  prompt: string;
  audio: string | null;
  answerLang: Lang;
  accepted: string[]; // canonicalized
  display?: string; // original orthography for reveal
}
export interface SpeakExercise extends ExerciseBase {
  type: "speak";
  prompt: string; // the AZ phrase to say
  audio: string; // AZ to play first
  accepted: string[]; // canonicalized transcripts
  display?: string;
}

export type Exercise =
  | SelectImageExercise
  | MultipleChoiceExercise
  | MatchPairsExercise
  | ListenChooseExercise
  | TranslateExercise
  | ArrangeExercise
  | TypeAnswerExercise
  | SpeakExercise;

export type ExerciseType = Exercise["type"];

export interface Lesson {
  id: string; // stable: `${unitId}-l${n}`
  unitId: string;
  index: number;
  title: string;
  kind: "vocab" | "phrases";
  estimatedMinutes: number;
  newWords: VocabItem[];
  exercises: Exercise[]; // pre-built & cached
}

export interface Unit extends UnitDef {
  index: number;
  color: string; // semantic accent token name
  lessons: Lesson[];
  wordCount: number;
}

export interface Course {
  id: string;
  fromLang: Lang;
  learnLang: Lang;
  learnLangName: string;
  ttsLang: string;
  ttsFallbacks: string[];
  units: Unit[];
}

// ---- Progress state ----
export interface LexemeRecord {
  ef: number;
  interval: number;
  reps: number;
  due: string; // YYYY-MM-DD
  lastReview: string;
  lapses: number; // count of failed reviews (q<3); leech when >=4. default 0
}

// ---- daily quests (schemaVersion 6, optional) ----
// The three quest KINDS, one per bucket. `volume` = earn XP; `quality` = a lesson
// skill goal; `system` = a nudge toward an under-used surface (review / Words).
export type QuestKind = "volume" | "quality" | "system";

// A single quest as MATERIALIZED for one local day. `id` is the stable template id
// (the pool key) — the display copy is resolved in i18n via `quest_${id}_title`.
// `target` is the goal count; `progress` is capped at `target`; `claimed` flips
// once the reward is banked (idempotent — a claim can never pay twice).
export interface DailyQuest {
  id: string; // template id, e.g. "earn_xp"
  kind: QuestKind;
  target: number;
  reward: number; // gems paid on claim
  progress: number; // 0..target
  claimed: boolean;
}

// Today's quest set: exactly three quests (one per kind) + a small "all three"
// bonus chest. `date` is the local YYYY-MM-DD the set was generated for — a new
// day regenerates deterministically and resets progress/claims (no quest streaks).
export interface DailyQuests {
  date: string; // local day this set belongs to
  quests: DailyQuest[]; // exactly 3
  bonusReward: number; // gems for clearing all three
  bonusClaimed: boolean;
}

export interface ProgressState {
  schemaVersion: number;
  courseId: string;
  tz: string;
  onboarded: boolean;
  fromLang: FromLang; // communication/teaching language (en | ru)
  theme: "light" | "dark" | "system";
  xp: { total: number; today: number; todayDate: string };
  dailyGoalXp: number;
  streak: {
    current: number;
    longest: number;
    lastActiveDate: string | null;
    freezesAvailable: number;
    freezeEquipped: boolean;
    // ---- streak-repair bookkeeping (schemaVersion 6, optional) ----
    // When a live streak (≥1) breaks past what a freeze could cover, reconcile()
    // records the length that was lost (`lastStreak`) and the local day it broke
    // on (`brokenAt`) so a ONE-TIME repair can be offered within a 48h window.
    // Cleared once a repair is taken or the window lapses. Absent on pre-v6 saves
    // and whenever there is no repairable break — the domain reads them defensively.
    lastStreak?: number;
    brokenAt?: string | null; // YYYY-MM-DD the break was first observed
  };
  hearts: { current: number; max: number; lastRefillTs: number };
  gems: number;
  completedLessons: Record<string, number>; // lessonId -> crowns
  lexemeStrength: Record<LexemeId, LexemeRecord>;
  settings: { soundEnabled: boolean; reduceMotion: boolean };
  achievements: Record<string, { unlockedAt: string; seen: boolean }>;
  xpByDay: Record<string, number>; // 'YYYY-MM-DD' -> xp earned that day (heatmap)
  tutorialSeen: boolean; // first-run Home coachmark dismissed
  milestonesPaid: Record<string, true>; // streak-milestone gem payouts already given, e.g. {"streak7":true}
  // Today's daily-quest set (schemaVersion 6, optional). Regenerated deterministically
  // per local day from a date-seed + learner state; progress is folded in from the
  // same commit-mutators that move XP/reviews. Absent on pre-v6 saves and until the
  // first reconcile of a v6 session materializes the day (the domain reads it defensively).
  quests?: DailyQuests;
  // ---- placement / section test-out bookkeeping (schemaVersion 5, optional) ----
  // Section indices (0-based) whose lessons were CROWNED via placement/checkpoint
  // test-out rather than played. Purely informational: the crowns themselves live
  // in completedLessons; this lets Words/Profile honestly mark tested-out content
  // and never fabricates SRS strength. Absent on pre-v5 saves.
  testedOutSections?: number[];
  // The furthest section the learner was placed at (start of their real level) and
  // when. Null/absent = never took placement (true-beginner default). placedSection
  // is the count of sections skipped, so the learner starts at unit
  // placedSection*SECTION_SIZE.
  placement?: { placedSection: number; at: string } | null;
  // Link to the synced account. Kept inside the blob so the state and its
  // last-synced base are written together. Absent unless signed in once.
  cloud?: CloudLink;
}

// What is uploaded: the state without the link and the device-local fields.
export type Content = Omit<ProgressState, "cloud" | "tz" | "theme" | "settings" | "hearts" | "fromLang" | "tutorialSeen">;

export interface CloudLink {
  userId: string;
  revision: number;
  base: Content;
  // Pushes whose outcome is unknown (no reply arrived). `from` is the local
  // content they were built from; kept so a push that did land is not re-added.
  pending?: PendingPush[];
}

export interface PendingPush {
  id: string;
  sent: Content;
  from: Content;
}

export interface LessonResult {
  gained: number;
  goalJustMet: boolean;
  streak: number;
  crowns: number;
  // Set true when a streak freeze was just consumed to bridge a missed day this
  // completion, so Complete can show the "Streak saved! ❄️" interstitial.
  freezeConsumed?: boolean;
}
