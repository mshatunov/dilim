// lessonSave.ts: keeps an unfinished lesson so an interruption does not lose it.
import type { Course, Exercise, Lesson } from "../domain/types";
import type { FromLang } from "../domain/i18n";

const KEY = "dilim.lesson.v1";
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
    localStorage.setItem(KEY, JSON.stringify(save));
  } catch {
    /* storage full or off: the lesson just cannot be resumed */
  }
}

export function loadLesson<M>(lessonId: string, lang: FromLang, baseIds: string, now = Date.now()): LessonSave<M> | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as LessonSave<M> | null;
    if (!s || s.lessonId !== lessonId || s.lang !== lang || s.baseIds !== baseIds) return null;
    if (now - s.at > MAX_AGE_MS || !(s.idx >= 0 && s.idx < s.items.length)) return null;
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
}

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
  return { lesson, ...questionNo(s.items, s.idx), auto: !s.left && now - s.at < AUTO_RESUME_MS };
}

export function markLessonLeft(): void {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as LessonSave<unknown> | null;
    if (s) localStorage.setItem(KEY, JSON.stringify({ ...s, left: true }));
  } catch {
    /* ignore */
  }
}

export function clearLesson(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
