import { memo } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import { canonicalLexeme, type Exercise, type Unit } from "../domain/types";
import { Card } from "../components/ui";
import { t, pick } from "../domain/i18n";

function Ring({ pct, color }: { pct: number; color: string }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <svg width="52" height="52" viewBox="0 0 52 52" className="shrink-0" role="img" aria-label={`${t("pm_completion")} ${pct}%`}>
      <circle cx="26" cy="26" r={r} fill="none" stroke="var(--line)" strokeWidth="6" />
      <circle
        cx="26" cy="26" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 26 26)"
        style={{ transition: "stroke-dashoffset .6s cubic-bezier(0.34, 1.56, 0.64, 1)" }}
      />
      <text x="26" y="30" textAnchor="middle" fontSize="13" fontWeight="800" fill="var(--ink)">{pct}%</text>
    </svg>
  );
}

function ProgressMapImpl({ onStartPractice }: { onStartPractice?: (exercises: Exercise[]) => void }) {
  const { state, course, lexemeIndex } = useApp();
  const stats = P.lexemeStats(state);
  const total = course.units.reduce((a, u) => a + u.lessons.length, 0);
  const doneLessons = course.units.reduce(
    (a, u) => a + u.lessons.filter((l) => P.isLessonDone(state, l.id)).length,
    0,
  );
  const crownsTotal = course.units.reduce(
    (a, u) => a + u.lessons.reduce((b, l) => b + P.crowns(state, l.id), 0),
    0,
  );
  const overall = P.courseProgress(state, course.units).pct;

  // Build a targeted review session from one unit's vocabulary: each word's
  // canonical lexeme → its original exercises via lexemeIndex, deduped, capped at
  // 14 (same shape Practice/Home use), launched through the isReview route.
  const buildUnitReview = (unit: Unit): Exercise[] => {
    const seen = new Set<string>();
    const out: Exercise[] = [];
    for (const v of unit.vocab) {
      const id = canonicalLexeme(v.lex ?? v.az);
      for (const ex of lexemeIndex.get(id) ?? []) {
        if (!seen.has(ex.id)) {
          seen.add(ex.id);
          out.push(ex);
        }
        if (out.length >= 14) break;
      }
      if (out.length >= 14) break;
    }
    return out.slice(0, 14);
  };

  return (
    <main className="pb-24 pt-3 px-4">
      <h1 className="font-display text-2xl mb-1" tabIndex={-1}>{t("pm_title")}</h1>
      <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>
        {t("pm_intro")}
      </p>

      <Card className="mb-4">
        <div className="flex items-center gap-4">
          <Ring pct={overall} color="var(--green)" />
          <div className="grid grid-cols-2 gap-x-5 gap-y-1 flex-1">
            <Stat label={t("pm_lessons")} value={`${doneLessons}/${total}`} />
            <Stat label={t("pm_crowns")} value={`👑 ${crownsTotal}`} />
            <Stat label={t("pm_wordsLearned")} value={stats.learned} />
            <Stat label={t("pm_strongWords")} value={stats.strong} />
            <Stat label={t("pm_totalXp")} value={state.xp.total} />
            <Stat label={t("pm_dueReview")} value={stats.due} />
          </div>
        </div>
      </Card>

      <div className="wide-2 flex flex-col gap-2.5">
        {course.units.map((unit, ui) => {
          const unlocked = P.isUnitUnlocked(state, course.units, ui);
          const prog = P.unitProgress(state, unit);
          const unitCrowns = unit.lessons.reduce((b, l) => b + P.crowns(state, l.id), 0);
          const completed = prog.total > 0 && prog.done === prog.total;
          const review = completed && onStartPractice ? buildUnitReview(unit) : [];
          return (
            <div
              key={unit.id}
              className="flex items-center gap-3 rounded-2xl border-2 p-3 anim-fadein-up"
              style={{ background: "var(--card)", borderColor: "var(--line)", opacity: unlocked ? 1 : 0.55, ["--i" as string]: ui } as React.CSSProperties}
            >
              <div
                className="w-11 h-11 rounded-xl grid place-items-center text-2xl shrink-0"
                style={{ background: `var(--${unit.color})` }}
                aria-hidden
              >
                {unit.icon}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-display font-extrabold truncate">
                  {ui + 1}. {unit.title} {unlocked ? "" : "🔒"}
                </div>
                <div className="text-[12px] mb-1" style={{ color: "var(--muted)" }}>{pick(unit.subtitle, unit.subtitleRu)}</div>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: "var(--line)" }}>
                  <div className="h-full rounded-full" style={{ width: `${prog.pct}%`, background: `var(--${unit.color})`, transition: "width .5s ease" }} />
                </div>
              </div>
              <div className="text-right shrink-0 flex flex-col items-end gap-1">
                <div className="font-display font-extrabold text-sm tabular-nums">{prog.done}/{prog.total}</div>
                {unitCrowns > 0 && <div className="text-[12px] tabular-nums" style={{ color: "var(--gold-text)" }}>👑 {unitCrowns}</div>}
                {review.length > 0 && (
                  <button
                    onClick={() => onStartPractice?.(review)}
                    className="rounded-full border-2 px-3 min-h-[44px] text-[11px] font-extrabold uppercase tracking-wide"
                    style={{ borderColor: "var(--sky)", color: "var(--sky-text)" }}
                  >
                    🔁 {t("map_reviewUnit")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}

export const ProgressMap = memo(ProgressMapImpl);

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{label}</div>
      <div className="font-display font-extrabold text-lg leading-tight tabular-nums">{value}</div>
    </div>
  );
}
