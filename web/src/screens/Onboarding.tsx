import { useEffect, useState } from "react";
import { CLOUD } from "../lib/config";
import { useApp } from "../store/AppStore";
import {
  buildCheckpointItems,
  placementStart,
  placementStep,
  applyTestOut,
  SECTION_SIZE,
  type PlacementResult,
} from "../domain/checkpoint";
import { track } from "../lib/analytics";
import { loadCheckpoint } from "../lib/lessonSave";
import { t, tf } from "../domain/i18n";
import { Mascot } from "../components/Mascot";
import { LangToggle } from "../components/LangToggle";
import { CheckpointPlayer } from "../components/CheckpointPlayer";
import { Button, Card } from "../components/ui";

// Placement is a small internal sub-flow of onboarding (never a separate route):
//   pick    → the main onboarding screen (payoff + optional placement branch)
//   intro   → heart-free placement reassurance, Start / Skip
//   running → one adaptive CheckpointPlayer rung at a time
//   result  → the single "Starting at Unit N" screen (we own it, not the runner)
type Phase = "pick" | "intro" | "running" | "result";

export function Onboarding({ onDone }: { onDone: () => void }) {
  const { state, course, commit, cloud } = useApp();
  const goal = state.dailyGoalXp; // the default; changed in Profile once XP means something
  // A placement test cut off by a closed app goes on from the same question.
  const [cutOff] = useState(() => loadCheckpoint("placement"));
  const [phase, setPhase] = useState<Phase>(cutOff ? "running" : "pick");
  // Adaptive placement bookkeeping.
  const [results, setResults] = useState<PlacementResult[]>(cutOff?.results ?? []);
  const [rungSection, setRungSection] = useState(cutOff?.section ?? 0);
  const [placedSection, setPlacedSection] = useState(0);
  const unitCount = course.units.length;

  // Signing in here brought an account that is already past onboarding.
  const synced = CLOUD && !!state.cloud && state.onboarded;
  useEffect(() => {
    if (synced && phase === "pick") onDone();
  }, [synced, phase, onDone]);

  // Finish onboarding as a true beginner (default flow — byte-identical to before
  // WF06 for a learner who never touches placement).
  const startBeginner = () => {
    commit((d) => {
      d.dailyGoalXp = goal;
      d.onboarded = true;
    });
    track({ name: "onboarding_complete", lang: state.fromLang, goal });
    onDone();
  };

  // Enter placement: mark onboarded (so a mid-placement reload lands on Home, not a
  // re-onboarding loop) + save the goal, then start the first adaptive rung.
  const beginPlacement = () => {
    commit((d) => {
      d.dailyGoalXp = goal;
      d.onboarded = true;
    });
    track({ name: "onboarding_complete", lang: state.fromLang, goal });
    track({ name: "placement_start" });
    const first = placementStart(unitCount);
    if (first.done || first.nextSection === null) {
      // Degenerate (0-section course) — nothing to place, go straight to Home.
      onDone();
      return;
    }
    setResults([]);
    setRungSection(first.nextSection);
    setPhase("running");
  };

  // One rung finished → fold the score in, decide the next rung or the final level.
  const onRungDone = (_passed: boolean, correct: number, total: number) => {
    const next = [...results, { correct, total }];
    setResults(next);
    const decision = placementStep(next, unitCount);
    if (!decision.done && decision.nextSection !== null) {
      setRungSection(decision.nextSection);
      // Remount the runner for the next section by staying in "running"; the
      // CheckpointPlayer is keyed on rungSection below so it resets cleanly.
      return;
    }
    // Done: apply test-out for the sections the learner cleared (placedSection is
    // the count of sections skipped; we test out indices 0..placedSection-1).
    if (decision.placedSection > 0) {
      commit((d) => applyTestOut(d, course, decision.placedSection - 1));
    }
    setPlacedSection(decision.placedSection);
    track({ name: "placement_complete", level: decision.placedSection });
    setPhase("result");
  };

  // ---- placement running: one adaptive rung ----
  if (phase === "running") {
    const items = buildCheckpointItems(course, rungSection, `placement:${rungSection}`);
    return (
      <CheckpointPlayer
        // Keyed on the section so escalating to the next rung fully resets state.
        key={`placement-${rungSection}`}
        items={items}
        seed={`placement:${rungSection}`}
        results={results}
        sectionIdx={rungSection}
        variant="placement"
        onExit={() => {
          // Bailing out of placement = start as a beginner (already onboarded).
          onDone();
        }}
        onDone={onRungDone}
      />
    );
  }

  // ---- placement result: the single "Starting at Unit N" screen ----
  if (phase === "result") {
    const startUnit = placedSection * SECTION_SIZE + 1; // 1-based unit the learner lands on
    const allTestedOut = placedSection >= course.units.length / SECTION_SIZE;
    return (
      <div className="max-w-[480px] mx-auto min-h-dvh flex flex-col items-center justify-center text-center px-6 pt-[max(2.5rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(2.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] gap-4">
        <Mascot size={140} mood="cheer" />
        <div role="status" aria-live="polite" className="flex flex-col items-center gap-2">
          <h1 className="font-display text-3xl anim-pop" style={{ color: "var(--brand)" }}>
            {placedSection === 0
              ? t("pl_resultBeginner")
              : allTestedOut
                ? t("pl_resultAllDone")
                : tf("pl_resultPlaced", { n: startUnit })}
          </h1>
          <p className="text-sm max-w-[38ch]" style={{ color: "var(--muted)" }}>
            {placedSection === 0
              ? t("pl_resultBeginnerBody")
              : allTestedOut
                ? t("pl_resultAllDoneBody")
                : t("pl_resultPlacedBody")}
          </p>
        </div>
        <Button block size="lg" className="mt-2" onClick={onDone}>
          {t("pl_continue")}
        </Button>
      </div>
    );
  }

  // ---- placement intro: heart-free reassurance ----
  if (phase === "intro") {
    return (
      <div className="max-w-[480px] mx-auto min-h-dvh flex flex-col items-center justify-center text-center px-6 pt-[max(2.5rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(2.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] gap-4">
        <Mascot size={140} mood="happy" />
        <h1 className="font-display text-3xl" style={{ color: "var(--brand)" }}>{t("pl_title")}</h1>
        <p className="text-sm max-w-[38ch]" style={{ color: "var(--muted)" }}>{t("pl_intro")}</p>
        <div className="w-full flex flex-col gap-2.5 mt-2">
          <Button block size="lg" onClick={beginPlacement}>{t("pl_start")}</Button>
          <button
            onClick={() => setPhase("pick")}
            className="rounded-2xl border-2 px-4 py-3 font-bold text-center"
            style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--muted)" }}
          >
            {t("pl_skip")}
          </button>
        </div>
      </div>
    );
  }

  // ---- pick: the main onboarding screen ----
  return (
    <main className="max-w-[480px] mx-auto min-h-dvh flex flex-col items-center text-center px-5 pt-[max(2.5rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(2.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] gap-3">
      <Mascot size={96} mood="cheer" />
      <h1 className="font-display text-5xl" style={{ color: "var(--brand)" }}>Dilim</h1>
      <p style={{ color: "var(--muted)" }}>{t("ob_subtitle")}</p>

      {/* Sell the outcome: one payoff line so the learner knows what they'll be able
          to DO before committing (absorbed 06-29 audit item). */}
      <p className="text-sm font-bold px-3" style={{ color: "var(--ink)" }}>{t("ob_payoff")}</p>

      <Card className="mt-1 w-full">
        <h2 className="font-display">{t("ob_lang")}</h2>
        <LangToggle />
      </Card>

      <Button block size="lg" className="mt-2" onClick={startBeginner}>{t("ob_start")}</Button>

      {/* Optional branch for partial-knowers — skippable, never blocks the default
          flow. Placement is heart-free and reassures right here. */}
      <button
        onClick={() => setPhase("intro")}
        className="w-full rounded-2xl border-2 px-4 py-3 text-left"
        style={{ borderColor: "var(--line)", background: "var(--card)", borderBottomWidth: 4 }}
      >
        <span className="block font-display font-extrabold text-[15px]" style={{ color: "var(--sky-text)" }}>
          {t("ob_knowTitle")}
        </span>
        <span className="block text-[12px]" style={{ color: "var(--muted)" }}>{t("ob_knowBody")}</span>
      </button>

      {CLOUD && cloud && !cloud.signedIn && (
        <button
          type="button"
          onClick={() => void cloud.signIn()}
          className="min-h-[44px] px-3 text-sm font-extrabold underline"
          style={{ color: "var(--sky-text)" }}
        >
          {t("ob_signIn")}
        </button>
      )}
      {CLOUD && cloud?.signedIn && (
        <p role="status" className="px-3 text-sm font-extrabold [overflow-wrap:anywhere]" style={{ color: "var(--green-text)" }}>
          {cloud.email ? tf("ob_signedIn", { email: cloud.email }) : t(`acct_status_${cloud.status}`)}
        </p>
      )}
    </main>
  );
}
