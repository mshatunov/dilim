// CheckpointPlayer — a straight assessment runner for the placement test and the
// per-section checkpoints. Deliberately a THIN wrapper over ExerciseView (the same
// shape as LessonPlayer's internal MiniReview) rather than a mode flag on
// LessonPlayer: an assessment has NO hearts, NO XP, NO streak, NO gems, NO
// achievements, NO teach-step, NO re-queue and creates NO SRS records. Reusing
// LessonPlayer would mean threading a "checkpoint" branch through every one of its
// economy code-paths (completeLesson / reviewLexeme / confetti / combo), which is
// both more invasive to the hottest file and more likely to regress the protected
// economy invariants (GLOBAL-CONTRACT §8). This component never even imports the
// economy functions, so "test-out grants no economy" is true by construction.
//
// Live accuracy is tracked quietly (the progress bar shows position, never score);
// there is no combo badge and no confetti until the pass moment. On finish it
// computes pass/fail (≥80%) and calls back — the CALLER owns the state mutation
// (applyTestOut) so this stays a pure UI shell.
import { useEffect, useRef, useState } from "react";
import type { Exercise } from "../domain/types";
import { checkAnswer, correctText, type Answer } from "../domain/grade";
import { stopSpeaking } from "../domain/audio";
import { isPass, passThreshold } from "../domain/checkpoint";
import { t, tf } from "../domain/i18n";
import { ExerciseView } from "./ExerciseView";
import { ReportMistake } from "./ReportMistake";
import { Mascot } from "./Mascot";
import { Button } from "./ui";
import { confetti, tone, haptic } from "./effects";
import { CHOICE_TYPES, ONE_TAP_TYPES, useAutoAdvance } from "../lib/choice";
import { keyTarget, useKeepFocus } from "../lib/keys";
import { clearCheckpoint, loadCheckpoint, saveCheckpoint, type CheckpointSave } from "../lib/lessonSave";


interface Props {
  items: Exercise[];
  seed: string; // what `items` were built from: an interrupted test resumes only on the same questions
  results?: CheckpointSave["results"]; // placement: the sections already done, kept with the save
  // 0-based section index this assessment covers, for the header/result copy.
  sectionIdx: number;
  // Result screen title/intro. `placement` reframes copy slightly (a placement rung
  // vs a section checkpoint) but the runner mechanics are identical.
  variant?: "checkpoint" | "placement";
  onExit: () => void;
  // Fired with the score once the learner finishes and taps continue on the result.
  // `passed` reflects the ≥80% gate; the caller decides what to unlock.
  onDone: (passed: boolean, correct: number, total: number) => void;
}

export function CheckpointPlayer({ items, seed, results = [], sectionIdx, variant = "checkpoint", onExit, onDone }: Props) {
  const [saved] = useState(() => {
    const s = loadCheckpoint(variant);
    return s?.seed === seed && s.idx < items.length ? s : null;
  });
  const [idx, setIdx] = useState(saved?.idx ?? 0);
  const [phase, setPhase] = useState<"input" | "correct" | "wrong">("input");
  const [answer, setAnswer] = useState<Answer>("");
  const [ready, setReady] = useState(false);
  const [correct, setCorrect] = useState(saved?.correct ?? 0);
  const [finished, setFinished] = useState(false);
  const [autoNext, setAutoNext] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [forced, setForced] = useState<{ i: number; nonce: number } | undefined>();
  // Mirror answer/ready into refs so the keydown handler grades the freshest value
  // (matches LessonPlayer — multi-tile word banks need the current answer).
  const answerRef = useRef<Answer>(answer);
  answerRef.current = answer;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const nonce = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const celebrated = useRef(false);

  if (items.length === 0) throw new Error("CheckpointPlayer: no items available");

  const ex = items[idx];
  const total = items.length;
  const pct = ((phase === "input" ? idx : idx + 1) / total) * 100;
  const passed = isPass(correct, total);

  // Verdict copy split so the ✅/❌ glyph is aria-hidden while the words announce.
  const verdictRaw = phase === "correct" ? t("lp_correct") : t("lp_answer");
  const vSpace = verdictRaw.indexOf(" ");
  const verdictGlyph = vSpace > 0 ? verdictRaw.slice(0, vSpace) : "";
  const verdictText = vSpace > 0 ? verdictRaw.slice(vSpace + 1) : verdictRaw;

  const quit = () => {
    if (!confirm(t("ckpt_quitConfirm"))) return;
    clearCheckpoint();
    onExit();
  };

  // Decided: the last question, or the pass mark is out of reach.
  const over = idx + 1 >= total || idx + 1 - correct > total - passThreshold(total);

  // iOS drops a backgrounded app: keep the place after every answer.
  useEffect(() => {
    if (finished || (phase !== "input" && over)) return;
    saveCheckpoint({ variant, section: sectionIdx, seed, idx: phase === "input" ? idx : idx + 1, correct, results, at: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, phase, finished]);

  const onCheck = () => {
    if (phase !== "input" || !readyRef.current) return;
    const ok = checkAnswer(ex, answerRef.current);
    tone(ok);
    haptic(ok ? 10 : 30);
    if (ok) setCorrect((c) => c + 1);
    setPhase(ok ? "correct" : "wrong");
  };

  const onContinue = () => {
    if (over) {
      clearCheckpoint();
      // Placement rungs are ADAPTIVE and internal — the per-rung score is never
      // shown to the learner (the orchestrator decides escalate/stop and owns the
      // single final "Starting at Unit N" screen). A section checkpoint, by
      // contrast, shows its own pass/fail result.
      if (variant === "placement") {
        onDone(isPass(correct, total), correct, total);
      } else {
        setFinished(true);
      }
      return;
    }
    setIdx((i) => i + 1);
    setPhase("input");
    setAnswer("");
    setReady(false);
  };

  useAutoAdvance(phase === "correct" && !finished && autoNext && !reporting, onContinue);

  // keyboard: Esc quit · Enter check/continue · 1-4 pick (choice types only).
  useEffect(() => {
    const el = rootRef.current;
    if (!el || finished) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        quit();
        return;
      }
      const on = keyTarget(e);
      if (e.key === "Enter" ? on === "control" : on === "field") return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (phase === "input") onCheck();
        else onContinue();
        return;
      }
      if (phase === "input" && /^[1-4]$/.test(e.key) && CHOICE_TYPES.has(ex.type)) {
        e.preventDefault();
        setForced({ i: Number(e.key) - 1, nonce: ++nonce.current });
      }
    };
    el.addEventListener("keydown", h);
    return () => el.removeEventListener("keydown", h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, idx, ex, finished]);

  // Focus the container on mount and each exercise change; clear the stale forced
  // 1-4 signal so it doesn't auto-answer the next choice exercise.
  useEffect(() => {
    setForced(undefined);
    if (!finished) rootRef.current?.focus();
  }, [idx, finished]);

  useKeepFocus(rootRef, [phase, answer]);

  // Stop any in-flight TTS on unmount so audio doesn't bleed into the next screen.
  useEffect(() => () => stopSpeaking(), []);

  // Focus the result heading + celebrate ONCE on a pass (no confetti before this).
  useEffect(() => {
    if (!finished) return;
    rootRef.current?.focus();
    if (passed && !celebrated.current) {
      celebrated.current = true;
      confetti();
    }
  }, [finished, passed]);

  if (finished) {
    const isPlacement = variant === "placement";
    return (
      <div
        ref={rootRef}
        tabIndex={-1}
        className="fixed inset-0 z-[60] max-w-[480px] mx-auto flex flex-col items-center justify-center text-center px-6 pt-[max(2rem,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(2rem,calc(env(safe-area-inset-bottom)+0.75rem))] outline-none"
        style={{ background: "var(--surface)" }}
      >
        <div role="status" aria-live="polite" aria-atomic="true" className="flex flex-col items-center gap-3">
          <Mascot size={120} mood={passed ? "cheer" : "neutral"} />
          <h1 className="font-display text-2xl anim-pop" tabIndex={-1} style={{ color: passed ? "var(--green-text)" : "var(--ink)" }}>
            {passed ? t("ckpt_passTitle") : t("ckpt_failTitle")}
          </h1>
          <p className="text-sm max-w-[36ch]" style={{ color: "var(--muted)" }}>
            {passed ? t("ckpt_passBody") : t("ckpt_failBody")}
          </p>
          <p className="font-display font-extrabold text-lg tabular-nums" aria-hidden>
            {correct}/{total}
          </p>
        </div>
        <div className="w-full mt-6 flex flex-col gap-2.5">
          <Button block size="lg" variant={passed ? "green" : "brand"} onClick={() => onDone(passed, correct, total)}>
            {isPlacement ? t("pl_continue") : passed ? t("ckpt_backToPath") : t("ckpt_tryAgain")}
          </Button>
          {/* On a checkpoint fail the learner returns to the path (no lockout timer,
              no penalty). Placement always advances via the single Continue above. */}
          {!isPlacement && !passed && (
            <button
              onClick={onExit}
              className="rounded-2xl border-2 px-4 py-3 font-bold text-center"
              style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--muted)" }}
            >
              {t("ckpt_close")}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="fixed inset-0 z-[60] max-w-[480px] mx-auto flex flex-col px-4 py-3 outline-none"
      style={{ background: "var(--surface)" }}
    >
      {/* top bar — quit ✕, progress, and a small badge marking this as an
          assessment (🎯) instead of the hearts HUD (there are no hearts here). */}
      <div className="flex items-center gap-3 mb-5 pt-[env(safe-area-inset-top)]">
        <button onClick={quit} aria-label={t("ckpt_quitAria")} className="w-11 h-11 -ml-3 shrink-0 grid place-items-center text-2xl" style={{ color: "var(--muted)" }}>✕</button>
        <div
          role="progressbar"
          aria-label={t("ckpt_progress")}
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={tf("lp_question", { a: idx + 1, b: total })}
          className="flex-1 h-4 rounded-full overflow-hidden"
          style={{ background: "var(--line)" }}
        >
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: "var(--sky)" }} />
        </div>
        <div
          className="font-extrabold text-sm shrink-0"
          style={{ color: "var(--sky-text)" }}
          aria-label={variant === "placement" ? t("pl_title") : tf("ckpt_sectionLabel", { n: sectionIdx + 1 })}
        >
          🎯
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* Keyed: every question slides in, so it is clear a new one has started. */}
        <div key={ex.id} className="q-enter">
        <div className="flex items-center justify-between gap-3 mb-3">
          <p className="m-0 text-[12px] font-extrabold" style={{ color: "var(--muted)" }}>{tf("lp_question", { a: idx + 1, b: total })}</p>
          <ReportMistake ex={ex} answer={answer} wrong={phase === "wrong"} open={reporting} setOpen={setReporting} />
        </div>
        <ExerciseView
          ex={ex}
          phase={phase}
          forced={forced}
          onChange={(a, r, submit = false) => {
            setAnswer(a);
            setAutoNext(submit);
            setReady(r);
            answerRef.current = a;
            readyRef.current = r;
            if (submit) onCheck();
          }}
        />
        </div>
      </div>

      {/* footer — the correct/wrong reveal reads exactly like a lesson (bolder tinted
          banner) so the assessment feels familiar, but there's no heart penalty. */}
      <div
        className="mt-auto pt-4 -mx-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{
          background: phase === "correct" ? "var(--green-soft)" : phase === "wrong" ? "var(--danger-soft)" : "transparent",
          borderTop: phase === "input" ? "none" : `3px solid ${phase === "correct" ? "var(--green)" : "var(--danger)"}`,
          borderTopLeftRadius: phase === "input" ? 0 : 20,
          borderTopRightRadius: phase === "input" ? 0 : 20,
        }}
      >
        <div role="status" aria-live="polite" aria-atomic="true">
          {phase !== "input" && (
            <div
              className="wf4-banner mb-3 anim-slideup"
              style={{ color: phase === "correct" ? "var(--green-text)" : "var(--danger-text)" }}
            >
              <div className="flex items-center gap-2 font-display font-extrabold text-2xl leading-tight">
                <span aria-hidden="true" className="wf4-banner-glyph text-3xl leading-none">{verdictGlyph}</span>
                <span>{verdictText}</span>
              </div>
              {phase === "wrong" && (
                <div className="mt-1 text-lg font-display font-extrabold" style={{ color: "var(--ink)" }}>{correctText(ex)}</div>
              )}
            </div>
          )}
        </div>
        {phase === "input" ? (
          <>
            {!ONE_TAP_TYPES.has(ex.type) && <Button block size="lg" disabled={!ready} onClick={onCheck}>{t("lp_check")}</Button>}
            <button onClick={() => setPhase("wrong")} className="block mx-auto mt-2 px-4 min-h-[44px] text-sm font-extrabold" style={{ color: "var(--muted)" }}>
              {t("ckpt_dontKnow")}
            </button>
          </>
        ) : (
          <Button block size="lg" variant={phase === "correct" ? "green" : "danger"} onClick={onContinue}>
            {t("lp_continue")}
          </Button>
        )}
        <div className="mt-2 text-center text-[11px] [@media(pointer:coarse)]:hidden" style={{ color: "var(--muted)" }}>
          {t("lp_kbHint")}
        </div>
      </div>
    </div>
  );
}
