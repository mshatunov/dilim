import { memo, useMemo } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import type { Exercise, LexemeId } from "../domain/types";
import { Mascot } from "../components/Mascot";
import { Button, Card } from "../components/ui";
import { t, tf } from "../domain/i18n";
import { pendingPractice } from "../lib/lessonSave";

// onForward navigates back to Home/Learn (the empty-state CTA). Optional so the
// component still typechecks/renders if a parent wires only onStart; when absent
// the forward CTA simply no-ops (App.tsx should pass it — see INTEGRATION-NOTES).
function PracticeImpl({
  onStart,
  onForward,
}: {
  onStart: (exercises: Exercise[]) => void;
  onForward?: () => void;
}) {
  const { state, course, lexemeIndex } = useApp();
  const pending = useMemo(() => pendingPractice(course, state.fromLang), [course, state.fromLang]);
  const stats = P.lexemeStats(state);

  // Resurface the ORIGINAL exercises that train the due words (SRS payoff). The
  // gate is now ≥1 due item, not ≥3: a sub-3 due set is padded with the learner's
  // weakest-EF LEARNED words (lowest easiness first) so a thin queue still yields a
  // worthwhile session instead of a dead end.
  const session = useMemo<Exercise[]>(() => {
    const seen = new Set<string>();
    const out: Exercise[] = [];
    const pushFor = (ids: LexemeId[]) => {
      for (const id of ids) {
        for (const ex of lexemeIndex.get(id) ?? []) {
          if (!seen.has(ex.id)) {
            seen.add(ex.id);
            out.push(ex);
          }
          if (out.length >= 14) return;
        }
        if (out.length >= 14) return;
      }
    };

    const due = P.dueLexemes(state, 40);
    pushFor(due);

    // Pad a thin queue (any due, but <3 distinct exercises) with weakest-EF learned
    // words so Practice is actionable the moment a single word is due.
    if (due.length > 0 && out.length < 3) {
      const dueSet = new Set(due);
      const weakest = Object.entries(state.lexemeStrength)
        .filter(([id]) => !dueSet.has(id))
        .sort((a, b) => a[1].ef - b[1].ef || a[0].localeCompare(b[0]))
        .map(([id]) => id);
      pushFor(weakest);
    }

    return out.slice(0, 14);
  }, [state, lexemeIndex]);

  const hasDue = stats.due > 0;
  const canPractice = session.length >= 1;

  return (
    <main className="wide-narrow pb-24 pt-3 px-5 flex flex-col items-center text-center">
      <Mascot size={104} />
      <h1 tabIndex={-1} className="font-display text-2xl mt-1 outline-none">
        {t("pa_title")}
      </h1>
      <p className="text-sm max-w-[340px]" style={{ color: "var(--muted)" }}>
        {pending || canPractice ? t("pa_intro") : stats.learned > 0 ? t("pa_introLater") : t("pa_introEmpty")}
      </p>

      <Card className="w-full my-4">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label={t("pa_learned")} value={stats.learned} />
          <Stat label={t("pa_dueNow")} value={stats.due} tone={hasDue ? "var(--brand)" : undefined} />
          <Stat label={t("pa_strong")} value={stats.strong} tone="var(--green-text)" />
        </div>
      </Card>

      {pending ? (
        <Button block size="lg" onClick={() => onStart(pending.exercises)}>
          {tf("pa_resume", { a: pending.a, b: pending.b })}
        </Button>
      ) : canPractice ? (
        <Button block size="lg" onClick={() => onStart(session)}>
          {tf("pa_practiceVerb", { n: session.length })}
        </Button>
      ) : (
        // Empty state is a forward route, not a dead disabled pill. Normal-case,
        // non-lg label so the RU copy never overflows the button.
        <Button
          block
          variant="ghost"
          className="normal-case whitespace-normal text-[15px] leading-snug"
          onClick={() => onForward?.()}
        >
          {t(stats.learned > 0 ? "pa_nextLesson" : "pa_learnFirst")}
        </Button>
      )}
    </main>
  );
}

function Stat({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div>
      <div className="font-display font-extrabold text-2xl tabular-nums" style={{ color: tone ?? "var(--ink)" }}>{value}</div>
      <div className="text-[11px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{label}</div>
    </div>
  );
}

export const Practice = memo(PracticeImpl);
