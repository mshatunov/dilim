// achievements.ts — pure badge definitions + unlock checker (Clock-injected).
import type { ProgressState } from "./types";
import { systemClock, lexemeStats, type Clock } from "./progress";

export interface Badge {
  id: string;
  label: string;
  labelRu: string;
  emoji: string;
  desc: string;
  descRu: string;
  test: (s: ProgressState) => boolean;
}

const crownsTotal = (s: ProgressState) =>
  Object.values(s.completedLessons).reduce((a, b) => a + b, 0);

export const BADGES: Badge[] = [
  { id: "first_lesson", label: "First steps", labelRu: "Первые шаги", emoji: "🐣", desc: "Finish your first lesson", descRu: "Пройдите первый урок", test: (s) => crownsTotal(s) >= 1 },
  { id: "lesson_ace", label: "Flawless", labelRu: "Безупречно", emoji: "🎯", desc: "Finish a lesson with no mistakes", descRu: "Пройдите урок без ошибок", test: (s) => s.achievements["lesson_ace"]?.unlockedAt != null },
  { id: "streak_3", label: "On a roll", labelRu: "В ударе", emoji: "🔥", desc: "Reach a 3-day streak", descRu: "Серия из 3 дней", test: (s) => s.streak.longest >= 3 },
  { id: "streak_7", label: "Week warrior", labelRu: "Неделя подряд", emoji: "📅", desc: "Reach a 7-day streak", descRu: "Серия из 7 дней", test: (s) => s.streak.longest >= 7 },
  { id: "streak_30", label: "Unstoppable", labelRu: "Не остановить", emoji: "🏆", desc: "Reach a 30-day streak", descRu: "Серия из 30 дней", test: (s) => s.streak.longest >= 30 },
  { id: "learned_25", label: "Word collector", labelRu: "Коллекционер слов", emoji: "📚", desc: "Learn 25 words", descRu: "Выучите 25 слов", test: (s) => lexemeStats(s).learned >= 25 },
  { id: "learned_100", label: "Vocabulary master", labelRu: "Мастер словаря", emoji: "🧠", desc: "Learn 100 words", descRu: "Выучите 100 слов", test: (s) => lexemeStats(s).learned >= 100 },
  { id: "crowns_10", label: "Crown hunter", labelRu: "Охотник за коронами", emoji: "👑", desc: "Earn 10 crowns", descRu: "Заработайте 10 корон", test: (s) => crownsTotal(s) >= 10 },
  { id: "xp_100", label: "Century", labelRu: "Сотня", emoji: "⭐", desc: "Earn 100 XP", descRu: "Заработайте 100 XP", test: (s) => s.xp.total >= 100 },
  { id: "xp_500", label: "High flyer", labelRu: "Высокий полёт", emoji: "🚀", desc: "Earn 500 XP", descRu: "Заработайте 500 XP", test: (s) => s.xp.total >= 500 },
];

// Stamps newly-unlocked badges and returns their ids. Idempotent: a badge
// already in s.achievements is never returned again. `lesson_ace` is special —
// it is granted by passing perfectLesson=true (it can't be derived from state).
export function checkAchievements(
  s: ProgressState,
  opts: { perfectLesson?: boolean } = {},
  clock: Clock = systemClock,
): string[] {
  const today = clock.today(s.tz);
  const unlocked: string[] = [];
  const grant = (id: string) => {
    if (!s.achievements[id]) {
      s.achievements[id] = { unlockedAt: today, seen: false };
      unlocked.push(id);
    }
  };
  if (opts.perfectLesson) grant("lesson_ace");
  for (const b of BADGES) {
    if (b.id === "lesson_ace") continue; // handled above
    if (b.test(s)) grant(b.id);
  }
  return unlocked;
}

export function markBadgesSeen(s: ProgressState): void {
  for (const a of Object.values(s.achievements)) a.seen = true;
}
