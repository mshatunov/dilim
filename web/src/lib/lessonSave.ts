// lessonSave.ts: keeps an unfinished lesson so an interruption does not lose it.
import type { Exercise } from "../domain/types";
import type { FromLang } from "../domain/i18n";

const KEY = "dilim.lesson.v1";
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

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
    if (now - s.at > MAX_AGE_MS || !(s.idx > 0 && s.idx < s.items.length)) return null;
    return s;
  } catch {
    return null;
  }
}

export function clearLesson(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
