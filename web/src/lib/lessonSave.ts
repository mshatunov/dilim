// lessonSave.ts: keeps an unfinished lesson so an interruption does not lose it.
import type { Course, Exercise, Lesson } from "../domain/types";
import type { FromLang } from "../domain/i18n";

const KEY = "dilim.lesson.v1";
const PRACTICE_KEY = "dilim.practice.v1";
const CHECKPOINT_KEY = "dilim.checkpoint.v1";
export const PRACTICE_ID = "practice"; // the lesson id of every review session
const keyOf = (lessonId: string) => (lessonId === PRACTICE_ID ? PRACTICE_KEY : KEY);
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Opening the app this soon after an interruption goes straight back into the lesson.
const AUTO_RESUME_MS = 30 * 60 * 1000;

export interface LessonSave<M> {
  lessonId: string;
  lang: FromLang;
  baseIds: string; // the course may change between visits; a different lesson is not resumed
  items: Exercise[];
  idx: number;
  mistakeCount: number;
  mistakes: M[];
  tally: [string, { hits: number; misses: number }][];
  requeued: string[];
  heartSafe: boolean;
  combo?: number;
  left?: boolean; // the learner pressed ✕: offer to continue, do not reopen by itself
  at: number;
}

export function saveLesson<M>(save: LessonSave<M>): void {
  try {
    localStorage.setItem(keyOf(save.lessonId), JSON.stringify(save));
  } catch {
    /* storage full or off: the lesson just cannot be resumed */
  }
}

export function loadLesson<M>(lessonId: string, lang: FromLang, baseIds: string, now = Date.now()): LessonSave<M> | null {
  try {
    const s = JSON.parse(localStorage.getItem(keyOf(lessonId)) ?? "null") as LessonSave<M> | null;
    if (!s || s.lessonId !== lessonId || s.lang !== lang || s.baseIds !== baseIds) return null;
    // Past the last question only the mistakes are left to look through.
    const last = s.mistakes.length > 0 ? s.items.length : s.items.length - 1;
    if (now - s.at > MAX_AGE_MS || !(s.idx >= 0 && s.idx <= last)) return null;
    return s;
  } catch {
    return null;
  }
}

export const exerciseIds = (items: Exercise[]): string => items.map((e) => e.id).join();

// A missed question comes back later as a copy; copies do not count as new questions.
export const isRepeat = (e: Exercise): boolean => e.id.includes("#rq");
export const questionNo = (items: Exercise[], idx: number): { a: number; b: number } => ({
  a: Math.max(1, items.slice(0, idx + 1).filter((e) => !isRepeat(e)).length),
  b: items.filter((e) => !isRepeat(e)).length,
});

export interface PendingLesson {
  lesson: Lesson;
  a: number;
  b: number;
  auto: boolean;
  at: number;
}

const progressOf = (s: LessonSave<unknown>, now: number) => ({
  ...questionNo(s.items, s.idx),
  auto: !s.left && now - s.at < AUTO_RESUME_MS,
  at: s.at,
});

// The unfinished lesson, if it still matches the course.
export function pendingLesson(course: Course, lang: FromLang, now = Date.now()): PendingLesson | null {
  let id: string | undefined;
  try {
    id = (JSON.parse(localStorage.getItem(KEY) ?? "null") as { lessonId?: string } | null)?.lessonId;
  } catch {
    return null;
  }
  const lesson = id && course.units.flatMap((u) => u.lessons).find((l) => l.id === id);
  const s = lesson && loadLesson(lesson.id, lang, exerciseIds(lesson.exercises), now);
  if (!lesson || !s) return null;
  return { lesson, ...progressOf(s, now) };
}

// The unfinished review session. Its questions were picked by what was due, so they come
// from the save; every one must still exist in the course.
export function pendingPractice(course: Course, lang: FromLang, now = Date.now()) {
  let exercises: Exercise[];
  try {
    const raw = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? "null") as LessonSave<unknown> | null;
    exercises = (raw?.items ?? []).filter((e) => !isRepeat(e));
  } catch {
    return null;
  }
  const s = exercises.length > 0 && loadLesson(PRACTICE_ID, lang, exerciseIds(exercises), now);
  if (!s) return null;
  const known = new Set(course.units.flatMap((u) => u.lessons.flatMap((l) => l.exercises.map((e) => e.id))));
  if (!exercises.every((e) => known.has(e.id))) return null;
  return { exercises, ...progressOf(s, now) };
}

// A test in progress. The questions follow from the seed, so only the score is kept. It
// is there only after an interruption: finishing the test or leaving it clears it.
export interface CheckpointSave {
  variant: "checkpoint" | "placement";
  section: number;
  seed: string;
  idx: number;
  correct: number;
  results: { correct: number; total: number }[]; // placement: the sections already done
  at: number;
}

export function saveCheckpoint(save: CheckpointSave): void {
  try {
    localStorage.setItem(CHECKPOINT_KEY, JSON.stringify(save));
  } catch {
    /* ignore */
  }
}

export function loadCheckpoint(variant: CheckpointSave["variant"], now = Date.now()): CheckpointSave | null {
  try {
    const s = JSON.parse(localStorage.getItem(CHECKPOINT_KEY) ?? "null") as CheckpointSave | null;
    if (!s || s.variant !== variant || now - s.at > AUTO_RESUME_MS || !Array.isArray(s.results)) return null;
    return Number.isInteger(s.section) && s.section >= 0 && s.idx >= 0 && s.correct >= 0 ? s : null;
  } catch {
    return null;
  }
}

export function clearCheckpoint(): void {
  try {
    localStorage.removeItem(CHECKPOINT_KEY);
  } catch {
    /* ignore */
  }
}

export function markLessonLeft(lessonId: string): void {
  try {
    const s = JSON.parse(localStorage.getItem(keyOf(lessonId)) ?? "null") as LessonSave<unknown> | null;
    if (s) localStorage.setItem(keyOf(lessonId), JSON.stringify({ ...s, left: true }));
  } catch {
    /* ignore */
  }
}

// Without an id: everything unfinished, for a progress reset.
export function clearLesson(lessonId?: string): void {
  try {
    if (lessonId) localStorage.removeItem(keyOf(lessonId));
    else for (const key of [KEY, PRACTICE_KEY, CHECKPOINT_KEY]) localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
