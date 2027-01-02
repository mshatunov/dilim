import { useEffect, useMemo, useRef, useState } from "react";
import type { Exercise, Lesson, LessonResult, VocabItem } from "../domain/types";
import { checkAnswer, correctText, type Answer } from "../domain/grade";
import * as P from "../domain/progress";
import { checkAchievements } from "../domain/achievements";
import { speak, stopSpeaking } from "../domain/audio";
import { makeRng, shuffle, hashSeed } from "../domain/generate";
import { t, tf, pick } from "../domain/i18n";
import { useApp } from "../store/AppStore";
import { ExerciseView } from "./ExerciseView";
import { ReportMistake } from "./ReportMistake";
import { MistakesReview, type Mistake } from "./MistakesReview";
import { TipsPanel } from "./TipsPanel";
import { Button } from "./ui";
import { confetti, tone, haptic } from "./effects";
import { nextCombo, comboVisible } from "../lib/combo";
import { track } from "../lib/analytics";
import { clearLesson, exerciseIds, isRepeat, loadLesson, markLessonLeft, questionNo, saveLesson } from "../lib/lessonSave";
import { CHOICE_TYPES, ONE_TAP_TYPES, useAutoAdvance } from "../lib/choice";
import { keyTarget, useKeepFocus, useTabTrap } from "../lib/keys";

interface Props {
  lesson: Lesson;
  exercises?: Exercise[]; // override (Practice mode)
  isReview?: boolean;
  onExit: () => void;
  onComplete: (result: LessonResult, accuracy: number, unlocked: string[]) => void;
}

// Exercise types whose misses are word-order / spelling / copula errors — these
// surface the authored unit.grammar snippet inline instead of a generic reveal.
const GRAMMAR_TYPES = new Set<Exercise["type"]>(["translate", "arrange", "type_answer"]);

export function LessonPlayer({ lesson, exercises, isReview = false, onExit, onComplete }: Props) {
  const { state, course, commit } = useApp();
  const baseItems = useMemo(() => exercises ?? lesson.exercises, [exercises, lesson]);
  const unit = useMemo(() => course.units.find((u) => u.id === lesson.unitId), [course, lesson.unitId]);
  // The unit rule explains phrases; next to a single mistyped word it is only noise.
  const grammarSnippet = unit && lesson.kind === "phrases" ? pick(unit.grammar, unit.grammarRu) : undefined;
  const baseIds = useMemo(() => exerciseIds(baseItems), [baseItems]);
  const [saved] = useState(() => loadLesson<Mistake>(lesson.id, state.fromLang, baseIds));

  // Teach phase: meet the new words BEFORE the first graded exercise. Gated to a
  // lesson's first encounter (new words present AND no crown yet) so reviews and
  // re-runs stay fast. Computed once from the entry-time state (a stable decision).
  const showTeachInitial = useMemo(
    () => !saved && !isReview && lesson.newWords.length > 0 && P.crowns(state, lesson.id) === 0,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // The FIRST-EVER lesson is heart-safe: a brand-new learner shouldn't lose hearts
  // on words they've just been shown for the first time.
  const heartSafe = useMemo(
    () => saved?.heartSafe ?? (!isReview && Object.keys(state.completedLessons).length === 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [phase, setPhase] = useState<"input" | "correct" | "wrong">("input");
  const [teaching, setTeaching] = useState(showTeachInitial);
  // Live mutable exercise queue — a missed item is re-inserted as a clone (fresh
  // id so the keyed ExerciseView remounts) so the learner produces it correctly at
  // least once before the lesson ends. Seeded from baseItems; never mutates props.
  const [items, setItems] = useState<Exercise[]>(() => saved?.items ?? baseItems);
  const seededFrom = useRef(baseItems);
  useEffect(() => {
    if (seededFrom.current === baseItems) return;
    seededFrom.current = baseItems;
    setItems(baseItems);
  }, [baseItems]);
  const [idx, setIdx] = useState(saved ? Math.min(saved.idx, saved.items.length - 1) : 0);
  const [answer, setAnswer] = useState<Answer>("");
  const [ready, setReady] = useState(false);
  // Latest answer/ready mirrored into refs so the keydown handler (registered in an
  // effect that does NOT depend on `answer`) grades the CURRENT answer, not a stale
  // truncated one captured at subscribe time (matters for multi-tile word banks).
  const answerRef = useRef<Answer>(answer);
  answerRef.current = answer;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const [mistakeCount, setMistakeCount] = useState(saved?.mistakeCount ?? 0);
  // In-lesson correct-STREAK combo: consecutive corrects, reset on any miss.
  // Surfaced as a "🔥 ×N" badge from 2-in-a-row (combo.ts owns the pure logic).
  const [combo, setCombo] = useState(saved?.combo ?? 0);
  const [autoNext, setAutoNext] = useState(false); // answered by one tap: a right answer moves on by itself
  const [hearts, setHearts] = useState(state.hearts.current);
  const [showReview, setShowReview] = useState(!!saved && saved.idx >= saved.items.length);
  const [showTips, setShowTips] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [outOfHearts, setOutOfHearts] = useState(false);
  const [forced, setForced] = useState<{ i: number; nonce: number } | undefined>();
  // Per-lexeme graded SRS accumulation: count hits/misses across the whole session
  // so finish() can map a 2-5 quality (not a binary 5/2) per word.
  const tally = useRef<Map<string, { hits: number; misses: number }>>(new Map(saved?.tally));
  const mistakeList = useRef<Mistake[]>(saved?.mistakes ?? []);
  const requeued = useRef<Set<string>>(new Set(saved?.requeued)); // base ids already re-queued once (cap 1/item)
  const nonce = useRef(0);
  const finished = useRef(false);
  const lessonRef = useRef<HTMLElement>(null);

  // Save on every answer: an answered question is behind the learner even if the app
  // closes before the next one opens.
  useEffect(() => {
    const at = phase === "input" ? idx : idx + 1;
    if (teaching || showReview || finished.current || (at >= items.length && mistakeList.current.length === 0)) return;
    saveLesson<Mistake>({
      lessonId: lesson.id, lang: state.fromLang, baseIds, items, idx: at, mistakeCount, heartSafe, combo,
      mistakes: mistakeList.current, tally: [...tally.current], requeued: [...requeued.current], at: Date.now(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, phase, teaching, items]);

  if (baseItems.length === 0) throw new Error("LessonPlayer: no exercises available");

  const ex = items[idx];
  const total = items.length;
  const pct = ((phase === "input" ? idx : idx + 1) / total) * 100;
  const questionLabel = isRepeat(ex) ? t("lp_repeat") : tf("lp_question", questionNo(items, idx));

  // Split the verdict copy ("✅ Correct!" / "❌ Answer:") into its leading glyph and
  // the spoken words, so the glyph can be aria-hidden while the words are announced.
  const verdictRaw = phase === "correct" ? t("lp_correct") : t("lp_answer");
  const verdictSpace = verdictRaw.indexOf(" ");
  const verdictGlyph = verdictSpace > 0 ? verdictRaw.slice(0, verdictSpace) : "";
  const verdictText = verdictSpace > 0 ? verdictRaw.slice(verdictSpace + 1) : verdictRaw;
  // Inline error contrast on a wrong word-order/spelling miss: surface the grammar.
  const showGrammarHint = phase === "wrong" && GRAMMAR_TYPES.has(ex.type) && !!grammarSnippet;

  const quit = () => {
    // Everything is saved, so leaving costs nothing and needs no question.
    markLessonLeft(lesson.id);
    onExit();
  };

  const recordQuality = (lexemes: string[], ok: boolean) => {
    for (const lx of lexemes) {
      const cur = tally.current.get(lx) ?? { hits: 0, misses: 0 };
      if (ok) cur.hits += 1;
      else cur.misses += 1;
      tally.current.set(lx, cur);
    }
  };

  const onCheck = () => {
    // Read from refs so an Enter keypress grades the freshest answer/ready, even
    // when invoked from the keydown handler's stale closure.
    const curAnswer = answerRef.current;
    if (phase !== "input" || !readyRef.current) return;
    const ok = checkAnswer(ex, curAnswer);
    recordQuality(ex.lexemes, ok);
    setCombo((c) => nextCombo(c, ok));
    tone(ok);
    haptic(ok ? 10 : 30);
    if (ok) {
      setPhase("correct");
    } else {
      // First-try misses (not re-queued clones) drive the mistakes recap + score.
      // A re-queued copy must not re-penalize accuracy.
      if (!isRepeat(ex)) {
        mistakeList.current.push({ ex, userAnswer: curAnswer, correct: correctText(ex), grammar: grammarSnippet });
        setMistakeCount((m) => m + 1);
        // Re-queue this item once: a fresh-id clone ~3 positions ahead so the
        // learner answers it correctly before the lesson can complete.
        const baseId = ex.id;
        if (!requeued.current.has(baseId)) {
          requeued.current.add(baseId);
          const clone = { ...ex, id: `${baseId}#rq${nonce.current++}` } as Exercise;
          setItems((prev) => {
            const next = prev.slice();
            const at = Math.min(idx + 3, next.length);
            next.splice(at, 0, clone);
            return next;
          });
        }
      }
      setPhase("wrong");
      if (!isReview && !heartSafe) {
        const left = commit((d) => P.loseHeart(d));
        setHearts(left);
      }
    }
  };

  // The answer stays on screen first; the sheet opens from the button under it.
  const noHearts = !isReview && !heartSafe && hearts <= 0;

  const onContinue = () => {
    // Out of hearts → decision sheet (practice-to-earn / gems / wait), never a
    // silent auto-fail. The crown/unlock gate already lives in completeLesson.
    if (phase === "wrong" && noHearts) {
      setOutOfHearts(true);
      return;
    }
    if (idx + 1 >= items.length) {
      if (mistakeList.current.length > 0) setShowReview(true);
      else finish(false);
      return;
    }
    setIdx((i) => i + 1);
    setPhase("input");
    setAnswer("");
    setReady(false);
  };

  useAutoAdvance(phase === "correct" && autoNext && !showTips && !reporting, onContinue);

  // Earning a heart (practice-to-earn / gem refill) resumes the lesson in place.
  const onHeartEarned = (left: number) => {
    setHearts(left);
    setOutOfHearts(false);
    // Advance past the failed item (or finish if it was the last) and keep going.
    if (idx + 1 >= items.length) {
      if (mistakeList.current.length > 0) setShowReview(true);
      else finish(false);
      return;
    }
    setIdx((i) => i + 1);
    setPhase("input");
    setAnswer("");
    setReady(false);
  };

  const finish = (failed: boolean) => {
    if (finished.current) return;
    finished.current = true;
    clearLesson(lesson.id);
    const perfect = mistakeCount === 0 && !failed;
    // Telemetry signals captured INSIDE the commit (where both the pre- and
    // post-completion state are visible) so streak-milestone / streak-loss can be
    // detected without a state round-trip. Coarse/anonymous; fired after commit.
    let milestoneDays = 0;
    let streakLostLen = 0;
    const { result, unlocked } = commit((d) => {
      // Flush graded SRS regardless — the learner still practiced the words. Map
      // accumulated hits/misses to an SM-2 quality band per lexeme (2-5).
      for (const [lx, { hits, misses }] of tally.current) {
        const q = misses === 0 ? 5 : hits > misses ? 4 : hits > 0 ? 3 : 2;
        P.reviewLexeme(d, lx, q);
      }
      const prevStreak = d.streak.current;
      const prevMilestones = { ...d.milestonesPaid };
      // A failed (out-of-hearts) attempt: no crown, no unlock, no XP, no streak,
      // no achievements — only the SRS flush above persists.
      const r = P.completeLesson(d, lesson.id, { perfect, isReview, failed });
      const u = failed ? [] : checkAchievements(d, { perfectLesson: perfect && !isReview });
      if (!failed && !isReview) {
        // A streak-milestone gem payout just landed → its key is newly present.
        for (const key of Object.keys(d.milestonesPaid)) {
          if (!prevMilestones[key]) {
            const m = P.CONFIG.streakMilestones.find((x) => x.key === key);
            if (m) milestoneDays = m.days;
          }
        }
        // advanceStreak resets current→1 only when a real gap broke a live streak
        // (continuation would keep/raise it), so prev≥2 dropping to 1 is a loss.
        if (prevStreak >= 2 && d.streak.current === 1) streakLostLen = prevStreak;
      }
      return { result: r, unlocked: u };
    });
    // Accuracy reflects first-try performance over the ORIGINAL items only —
    // re-queued clones never count against (or pad) the score.
    const accuracy = Math.round(((baseItems.length - mistakeCount) / baseItems.length) * 100);
    // Anonymous product telemetry (opt-out-gated, no-op when env unset). One coarse
    // completion event + any streak signals. `unit?.index` is 0-based; eventPath
    // renders it 1-based. Practice/review both surface as practice_complete (the
    // app routes every review through one shape — see WF03 report).
    if (failed) {
      track({ name: "lesson_failed", reason: "hearts" });
    } else if (isReview) {
      track({ name: "practice_complete" });
    } else {
      // firstEver = the FIRST crown on this lesson (crowns just became 1) — this is
      // what the activation funnel (onboarding → first lesson complete) segments on.
      track({ name: "lesson_complete", unitIndex: unit?.index ?? 0, firstEver: result.crowns === 1, perfect });
    }
    if (milestoneDays > 0) track({ name: "streak_milestone", days: milestoneDays });
    if (streakLostLen > 0) track({ name: "streak_lost", length: streakLostLen });
    if (!failed) confetti();
    onComplete(result, accuracy, unlocked);
  };

  // keyboard shortcuts: Esc quit · ? tips · r replay · Enter check/continue · 1-4 pick
  useEffect(() => {
    const el = lessonRef.current;
    if (!el) return;
    const h = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return; // Escape has just closed the tips, not the lesson
      if (e.key === "Escape") {
        e.preventDefault();
        quit();
        return;
      }
      if (showReview || teaching || outOfHearts) return;
      const on = keyTarget(e);
      if (e.key === "Enter" ? on === "control" : on === "field") return;
      if (e.key === "?" && unit) {
        e.preventDefault();
        setShowTips((v) => !v);
        return;
      }
      if (showTips) return;
      if (e.key === "r" && "audio" in ex && ex.audio && !(ex.type === "select_image" && phase === "input")) {
        speak(ex.audio as string);
        return;
      }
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
  }, [phase, ready, idx, showReview, showTips, teaching, outOfHearts, ex, unit]);

  // Focus the lesson container on mount and on every exercise change so keyboard
  // shortcuts fire without a manual click, and clear the stale `forced` 1-4 signal
  // (otherwise the leftover value auto-answers the next choice exercise on mount).
  useEffect(() => {
    setForced(undefined);
    if (!teaching && !showReview) lessonRef.current?.focus();
  }, [idx, teaching, showReview]);

  useKeepFocus(lessonRef, [phase, answer]);

  // Stop any in-flight TTS when the player unmounts (exit, completion, route
  // change) so an Azerbaijani phrase doesn't keep playing over the next screen.
  useEffect(() => () => stopSpeaking(), []);

  if (showReview) {
    return <MistakesReview mistakes={mistakeList.current} onDone={() => finish(false)} />;
  }

  // ---- Teach phase: meet-the-words cards before the first graded exercise ----
  if (teaching) {
    return (
      <TeachStep
        words={lesson.newWords}
        seed={lesson.id}
        onDone={() => {
          setTeaching(false);
          lessonRef.current?.focus();
        }}
        onQuit={quit}
      />
    );
  }

  return (
    <main ref={lessonRef} tabIndex={-1} className="max-w-[480px] mx-auto h-dvh flex flex-col px-4 py-3 outline-none">
      {/* top bar */}
      <div className="flex items-center gap-3 mb-5 pt-[env(safe-area-inset-top)]">
        <button onClick={quit} aria-label={t("lp_quitAria")} className="w-11 h-11 -ml-3 shrink-0 grid place-items-center text-2xl" style={{ color: "var(--muted)" }}>✕</button>
        <div
          role="progressbar"
          aria-label={t("lp_progress")}
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={questionLabel}
          className="flex-1 h-4 rounded-full overflow-hidden"
          style={{ background: "var(--line)" }}
        >
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: "var(--green)" }} />
        </div>
        {/* Correct-streak combo — a small "🔥 ×N" momentum badge from 2-in-a-row,
            reset on a miss. Decorative flourish: it carries an aria-label so it's
            discoverable, but no aria-live so it doesn't compete with the footer's
            verdict status region on every correct. Keyed on `combo` so it re-pops
            (wf4-combo) each time it climbs; reduced-motion snaps it (index.css). */}
        {comboVisible(combo) && (
          <div
            key={combo}
            role="img"
            aria-label={tf("lp_comboAria", { n: combo })}
            className="wf4-combo shrink-0 inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 font-display font-extrabold text-sm tabular-nums"
            style={{ background: "var(--gold-soft)", color: "var(--gold-text)" }}
          >
            <span aria-hidden="true">🔥</span>
            <span aria-hidden="true">×{combo}</span>
          </div>
        )}
        {unit && (
          <button onClick={() => setShowTips(true)} aria-label={t("lp_tips")} className="w-11 h-11 -mx-2 shrink-0 grid place-items-center text-xl" style={{ color: "var(--sky)" }}>💡</button>
        )}
        {!isReview && (
          <div aria-live="polite" aria-atomic="true" className="font-extrabold text-sm" style={{ color: "var(--danger-text)" }}>
            <span role="img" aria-label={tf("lp_heartsLeft", { n: hearts })}>❤️ {hearts}</span>
          </div>
        )}
        {isReview && <div role="img" className="font-extrabold text-sm" style={{ color: "var(--sky-text)" }} aria-label={t("lp_practiceMode")}>🔁</div>}
      </div>

      {/* exercise — scrolls independently so the Check footer stays in view on
          short/landscape screens and long word-banks */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* Keyed: every question slides in, so it is clear a new one has started. */}
        <div key={ex.id} className="q-enter">
        <div className="flex items-center justify-between gap-3 mb-3">
          <p className="m-0 text-[12px] font-extrabold" style={{ color: "var(--muted)" }}>{questionLabel}</p>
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
          onSkip={onContinue}
        />
        </div>
      </div>

      {/* footer — on grade it becomes a bolder colored banner: soft-tinted surface
          plus a thick verdict-colored top accent so the correct/wrong beat reads as
          a satisfying reveal, not a thin bar. Transparent + flat during input. */}
      <div
        className="mt-auto pt-4 -mx-4 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{
          background: phase === "correct" ? "var(--green-soft)" : phase === "wrong" ? "var(--danger-soft)" : "transparent",
          borderTop: phase === "input" ? "none" : `3px solid ${phase === "correct" ? "var(--green)" : "var(--danger)"}`,
          borderTopLeftRadius: phase === "input" ? 0 : 20,
          borderTopRightRadius: phase === "input" ? 0 : 20,
        }}
      >
        {/* Always-present live region so the correct/wrong verdict is announced to
            screen readers when it appears (an element added on demand may be missed).
            The ✅/❌ glyph is decorative → aria-hidden; the words carry the meaning. */}
        <div role="status" aria-live="polite" aria-atomic="true">
          {phase !== "input" && (
            <div
              className="wf4-banner mb-3 anim-slideup"
              style={{ color: phase === "correct" ? "var(--green-text)" : "var(--danger-text)" }}
            >
              {/* Bolder verdict headline: an enlarged glyph + display type so the
                  emotionally-central correct/wrong beat lands with energy. The glyph
                  stays aria-hidden; the words carry the meaning for SRs. */}
              <div className="flex items-center gap-2 font-display font-extrabold text-2xl leading-tight">
                <span aria-hidden="true" className="wf4-banner-glyph text-3xl leading-none">{verdictGlyph}</span>
                <span>{verdictText}</span>
              </div>
              {phase === "wrong" && (
                <>
                  <div className="mt-1 text-lg font-display font-extrabold" style={{ color: "var(--ink)" }}>{correctText(ex)}</div>
                  {showGrammarHint && (
                    <div className="mt-1 text-sm font-bold" style={{ color: "var(--ink)" }}>💡 {grammarSnippet}</div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        {phase === "input" ? !ONE_TAP_TYPES.has(ex.type) && (
          <Button block size="lg" disabled={!ready} onClick={onCheck}>{t("lp_check")}</Button>
        ) : (
          <Button block size="lg" variant={phase === "correct" ? "green" : "danger"} onClick={onContinue}>
            {phase === "wrong" && noHearts ? t("lp_outOfHearts") : t("lp_continue")}
          </Button>
        )}
        <div className="mt-2 text-center text-[11px] [@media(pointer:coarse)]:hidden" style={{ color: "var(--muted)" }}>
          {t("lp_kbHint")}{unit ? t("lp_kbTips") : ""}
        </div>
      </div>

      {showTips && <TipsPanel unit={unit} onClose={() => setShowTips(false)} />}
      {outOfHearts && (
        <OutOfHeartsSheet
          baseItems={baseItems}
          seed={lesson.id}
          onEarned={onHeartEarned}
          onClose={quit}
        />
      )}
    </main>
  );
}

/* ---------- Teach step: meet-the-words intro ---------- */
function TeachStep({
  words,
  seed,
  onDone,
  onQuit,
}: {
  words: VocabItem[];
  seed: string;
  onDone: () => void;
  onQuit: () => void;
}) {
  const cards = useMemo(() => shuffle(words, makeRng(hashSeed(seed + ":teach"))), [words, seed]);
  const rootRef = useRef<HTMLElement>(null);
  // Autoplay the first word and focus the container on mount.
  useEffect(() => {
    rootRef.current?.focus();
    if (cards[0]) speak(cards[0].az);
    return () => stopSpeaking();
  }, [cards]);

  return (
    <main
      ref={rootRef}
      tabIndex={-1}
      className="max-w-[480px] mx-auto h-dvh flex flex-col px-5 py-6 outline-none"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onQuit();
        } else if (e.key === "Enter" && keyTarget(e) === "page") {
          e.preventDefault();
          onDone();
        }
      }}
    >
      <div className="flex items-center gap-3 mb-2 pt-[env(safe-area-inset-top)]">
        <button onClick={onQuit} aria-label={t("lp_quitAria")} className="w-11 h-11 -ml-3 shrink-0 grid place-items-center text-2xl" style={{ color: "var(--muted)" }}>✕</button>
        <h1 className="font-display text-2xl min-w-0 [overflow-wrap:anywhere]">{t("teach_title")}</h1>
      </div>
      <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>{t("teach_meet")}</p>
      <div className="flex-1 overflow-y-auto flex flex-col gap-3">
        {cards.map((w) => (
          <button
            key={w.lex ?? w.az}
            onClick={() => speak(w.az)}
            aria-label={`${w.az} — ${pick(w.en, w.ru)}`}
            className="rounded-2xl border-2 p-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-left transition anim-pop"
            style={{ background: "var(--card)", borderColor: "var(--line)", borderBottomWidth: 4 }}
          >
            <span className="text-4xl leading-none shrink-0" aria-hidden>{w.emoji ?? "🔤"}</span>
            <span className="flex-1 basis-[7rem] min-w-0 [overflow-wrap:anywhere]">
              <span lang="az" className="block font-display text-xl font-extrabold" style={{ color: "var(--ink)" }}>{w.az}</span>
              <span className="block text-sm" style={{ color: "var(--muted)" }}>{pick(w.en, w.ru)}</span>
            </span>
            <span className="ml-auto text-2xl shrink-0" style={{ color: "var(--sky)" }} aria-hidden>🔊</span>
          </button>
        ))}
      </div>
      <Button block size="lg" className="mt-4 mb-[env(safe-area-inset-bottom)]" onClick={onDone}>{t("teach_gotIt")}</Button>
    </main>
  );
}

/* ---------- Out-of-hearts decision sheet ---------- */
function OutOfHeartsSheet({
  baseItems,
  seed,
  onEarned,
  onClose,
}: {
  baseItems: Exercise[];
  seed: string;
  onEarned: (heartsLeft: number) => void;
  onClose: () => void;
}) {
  const { state, commit } = useApp();
  const [earning, setEarning] = useState(false);
  const [nextIn, setNextIn] = useState(() => P.timeToNextHeartMs(state));
  const sheetRef = useRef<HTMLDivElement>(null);
  const canAffordGems = state.gems >= P.CONFIG.heartRefillGems;

  useTabTrap(sheetRef);

  // Live "next heart in mm:ss" countdown for the Wait option.
  useEffect(() => {
    const id = setInterval(() => setNextIn(P.timeToNextHeartMs(state)), 1000);
    return () => clearInterval(id);
  }, [state]);

  // Focus the sheet on mount; restore focus on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const fmt = (ms: number) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };

  // Practice-to-earn: a short 3-item review set; on completion grant a heart via
  // the free-refill path (failure becomes a retention rep).
  const reviewSet = useMemo(
    () => shuffle(baseItems, makeRng(hashSeed(seed + ":earn"))).slice(0, Math.min(3, baseItems.length)),
    [baseItems, seed],
  );

  if (earning) {
    return (
      <MiniReview
        onQuit={() => setEarning(false)}
        items={reviewSet}
        onDone={() => {
          const left = commit((d) => {
            P.refillHeartsFree(d);
            return d.hearts.current;
          });
          onEarned(left);
        }}
      />
    );
  }

  const refillWithGems = () => {
    const left = commit((d) => (P.refillHeartsWithGems(d) ? d.hearts.current : -1));
    if (left >= 0) {
      track({ name: "oo_hearts_choice", choice: "gems" });
      onEarned(left);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: "rgba(0,0,0,.5)" }} role="dialog" aria-modal="true" aria-label={t("hearts_outTitle")}>
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="w-full max-w-[480px] rounded-t-3xl p-5 anim-slideup outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)" }}
      >
        <h2 className="font-display text-xl mb-1">💔 {t("hearts_outTitle")}</h2>
        <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>{t("hearts_outBody")}</p>
        <div className="flex flex-col gap-2.5">
          <Button block size="lg" onClick={() => { track({ name: "oo_hearts_choice", choice: "practice" }); setEarning(true); }}>{t("hearts_practiceEarn")}</Button>
          <Button block size="lg" variant="gold" disabled={!canAffordGems} onClick={refillWithGems}>
            {t("hearts_refillGems")} · 💎 {P.CONFIG.heartRefillGems}
          </Button>
          <button
            onClick={() => { track({ name: "oo_hearts_choice", choice: "wait" }); onClose(); }}
            className="rounded-2xl border-2 px-4 py-3 font-bold text-center"
            style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--muted)" }}
          >
            {t("hearts_wait")} · {t("hearts_nextIn").replace("{t}", fmt(nextIn))}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Mini review (3 items) to earn a heart back ---------- */
function MiniReview({ items, onDone, onQuit }: { items: Exercise[]; onDone: () => void; onQuit: () => void }) {
  const [idx, setIdx] = useState(0);
  const [phase, setPhase] = useState<"input" | "done">("input");
  const [answer, setAnswer] = useState<Answer>("");
  const [ready, setReady] = useState(false);
  const answerRef = useRef<Answer>(answer);
  answerRef.current = answer;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    rootRef.current?.focus();
    return () => stopSpeaking();
  }, [idx]);
  useKeepFocus(rootRef, [phase, answer]);

  const [right, setRight] = useState(false);
  const [autoNext, setAutoNext] = useState(false);
  useAutoAdvance(phase === "done" && right && autoNext, () => next());

  if (items.length === 0) {
    // Nothing to drill (shouldn't happen) — grant immediately.
    onDone();
    return null;
  }
  const ex = items[idx];

  const check = () => {
    if (phase !== "input" || !readyRef.current) return;
    const ok = checkAnswer(ex, answerRef.current);
    tone(ok);
    setRight(ok);
    setPhase("done");
  };
  const next = () => {
    if (idx + 1 >= items.length) {
      onDone();
      return;
    }
    setIdx((i) => i + 1);
    setPhase("input");
    setAnswer("");
    setReady(false);
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="fixed inset-0 z-[60] flex flex-col max-w-[480px] mx-auto px-4 py-3 outline-none"
      style={{ background: "var(--surface)" }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && keyTarget(e) !== "control") {
          e.preventDefault();
          if (phase === "input") check();
          else next();
        }
      }}
    >
      <div className="flex items-center gap-1 mb-5 pt-[env(safe-area-inset-top)]">
        <button onClick={onQuit} aria-label={t("tp_close")} className="w-11 h-11 -ml-3 shrink-0 grid place-items-center text-2xl" style={{ color: "var(--muted)" }}>✕</button>
        <div className="font-extrabold text-sm" style={{ color: "var(--sky-text)" }} aria-label={t("hearts_practiceEarn")}>🔁 {idx + 1}/{items.length}</div>
      </div>
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        <ExerciseView key={ex.id} ex={ex} phase={phase === "input" ? "input" : right ? "correct" : "wrong"} onChange={(a, r, submit = false) => { setAnswer(a); setReady(r); setAutoNext(submit); answerRef.current = a; readyRef.current = r; if (submit) check(); }} />
      </div>
      <div className="mt-auto pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <div role="status" aria-live="polite">
          {phase === "done" && (
            <div className="mb-3 font-display font-extrabold text-xl" style={{ color: right ? "var(--green-text)" : "var(--danger-text)" }}>
              {right ? t("lp_correct") : t("lp_answer")}
              {!right && <div className="text-lg" style={{ color: "var(--ink)" }}>{correctText(ex)}</div>}
            </div>
          )}
        </div>
        {phase === "input" ? !ONE_TAP_TYPES.has(ex.type) && (
          <Button block size="lg" disabled={!ready} onClick={check}>{t("lp_check")}</Button>
        ) : (
          <Button block size="lg" variant={right ? "green" : "danger"} onClick={next}>{t("lp_continue")}</Button>
        )}
      </div>
    </div>
  );
}
