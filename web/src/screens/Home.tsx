import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import {
  buildCheckpointItems,
  CHECKPOINT_ITEMS,
  passThreshold,
  applyTestOut,
  isSectionCleared,
  sectionCount,
  sectionOfUnit,
  SECTION_SIZE,
} from "../domain/checkpoint";
import type { Exercise, Lesson, Unit } from "../domain/types";
import { todaysQuests } from "../domain/quests";
import { t, pick, tf } from "../domain/i18n";
import { track } from "../lib/analytics";
import { scheduleReminder, type ReminderState } from "../lib/reminders";
import { Coachmark } from "../components/Mascot";
import { CheckpointPlayer } from "../components/CheckpointPlayer";
import { QuestCard } from "../components/QuestCard";
import { RepairSheet } from "../components/RepairSheet";
import { loadCheckpoint, pendingLesson } from "../lib/lessonSave";
import { trailAccentPointCount } from "../lib/trail";

// Serpentine zig-zag of the lesson nodes. Clamped to ±56 (was ±66) so the active
// "Start" pill — which is wider than the 68px node — stays inside the px-4 section
// on a 320px screen; the section also gets overflow-x-clip to hide any spill.
const OFFSETS = [0, 44, 56, 44, 0, -44, -56, -44];

// Dark ink for white-failing (light) hues. White #fff on these unit bases drops
// below WCAG AA, so the unit header + active node ink switches to this instead.
const DARK_INK = "#1a1205";
// Unit accent tokens whose base color carries enough contrast for WHITE text
// (white-on-base ≥ ~4.4:1). Everything NOT here (green, sky, gold — the lighter
// hues) gets DARK_INK. Derived by luminance against the CURRENT index.css tokens
// (several were darkened post-audit), not the report's stale bright-palette list.
const WHITE_OK = new Set(["brand", "crimson", "orange", "teal", "rose", "lime", "indigo", "violet"]);
const inkFor = (color: string) => (WHITE_OK.has(color) ? "#fff" : DARK_INK);

// Tiny progress ring for the unit header — a thin arc around the done/total pill
// reflecting prog.pct. Decorative (aria-hidden): the "{done}/{total}" text inside
// stays the accessible value. Stroke uses the header ink at low/high alpha so it
// reads on ANY unit base color and flips correctly in dark mode.
function HeaderRing({ pct, ink, children }: { pct: number; ink: string; children: React.ReactNode }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid place-items-center" style={{ width: 44, height: 44 }}>
      <svg width="44" height="44" viewBox="0 0 44 44" className="absolute inset-0" aria-hidden>
        <circle cx="22" cy="22" r={r} fill="none" stroke={ink} strokeOpacity={0.25} strokeWidth="3.5" />
        <circle
          cx="22" cy="22" r={r} fill="none" stroke={ink} strokeWidth="3.5" strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform="rotate(-90 22 22)"
          style={{ transition: "stroke-dashoffset .6s cubic-bezier(0.34, 1.56, 0.64, 1)" }}
        />
      </svg>
      <div className="font-display text-[13px] leading-none tabular-nums relative">{children}</div>
    </div>
  );
}

// Measured geometry for the serpentine trail. The node column is a plain flex
// stack whose row heights are NOT uniform (only the active node carries the START
// pill), so a fixed-math SVG would drift. We instead measure each node's live
// center relative to the list container and thread a polyline through them. Pure
// runtime measurement → reduced-motion irrelevant (the path is static). jsdom /
// SSR return zeroed rects and expose no ResizeObserver → guarded, degenerate
// (invisible) output, tests unaffected.
type TrailGeom = { w: number; h: number; pts: [number, number][] };

function useTrailGeom(containerRef: React.RefObject<HTMLDivElement | null>, deps: unknown[]): TrailGeom {
  const [geom, setGeom] = useState<TrailGeom>({ w: 0, h: 0, pts: [] });

  const measure = useCallback(() => {
    const box = containerRef.current;
    if (!box) return;
    const base = box.getBoundingClientRect();
    const nodes = box.querySelectorAll<HTMLElement>("[data-path-node]");
    const pts: [number, number][] = [];
    nodes.forEach((n) => {
      const r = n.getBoundingClientRect();
      pts.push([r.left - base.left + r.width / 2, r.top - base.top + r.height / 2]);
    });
    setGeom((prev) => {
      // avoid a re-render churn loop: only commit when something actually moved.
      if (
        prev.w === base.width &&
        prev.h === base.height &&
        prev.pts.length === pts.length &&
        prev.pts.every((p, i) => p[0] === pts[i][0] && p[1] === pts[i][1])
      ) {
        return prev;
      }
      return { w: base.width, h: base.height, pts };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef]);

  useLayoutEffect(() => {
    measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      ro = new ResizeObserver(() => measure());
      ro.observe(containerRef.current);
    }
    window.addEventListener("resize", measure);
    // Web-font swap (Baloo 2 / Nunito) shifts row heights after first paint —
    // remeasure once fonts settle so the trail lands on the final node centers.
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    fonts?.ready.then(measure).catch(() => {});
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure]);

  return geom;
}

// One unit's node column + the trail woven behind it. Split into its own component
// so the measuring hook runs once per unit (never inside a .map loop → satisfies
// rules-of-hooks) and each unit owns its container ref.
function UnitNodes({
  unit,
  unlocked,
  showCoachmark,
  isFirstActionableUnit,
  frontier,
  pending,
  onStart,
}: {
  unit: Unit;
  unlocked: boolean;
  showCoachmark: boolean;
  isFirstActionableUnit: boolean;
  pending: ReturnType<typeof pendingLesson>;
  frontier: number; // count of completed lessons in this unit = index of the active node
  onStart: (unit: Unit, lesson: Lesson) => void;
}) {
  const { state } = useApp();
  const listRef = useRef<HTMLDivElement>(null);
  // remeasure when the frontier moves (a lesson completes flips node states/pill).
  const geom = useTrailGeom(listRef, [frontier, unit.lessons.length, unlocked]);

  const toPolyPoints = (pts: [number, number][]) => pts.map(([x, y]) => `${x},${y}`).join(" ");
  // Muted track through every node; accent track only through the completed run
  // plus the segment feeding into the active node (index === frontier). Two plain
  // polylines → no dash-length math, and the tint follows the unit accent.
  const donePts = geom.pts.slice(0, trailAccentPointCount(frontier, geom.pts.length));

  return (
    <div ref={listRef} className="relative flex flex-col items-center gap-3 mt-4">
      {geom.pts.length > 1 && (
        <svg
          className="absolute inset-0 pointer-events-none path-trail"
          width={geom.w}
          height={geom.h}
          viewBox={`0 0 ${geom.w} ${geom.h}`}
          aria-hidden
        >
          <polyline
            points={toPolyPoints(geom.pts)}
            fill="none"
            stroke="var(--line-strong)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeDasharray="2 12"
          />
          {donePts.length > 1 && (
            <polyline
              points={toPolyPoints(donePts)}
              fill="none"
              stroke={`var(--${unit.color})`}
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      )}

      {unit.lessons.map((lesson, li) => {
        const done = P.isLessonDone(state, lesson.id);
        const lUnlocked = unlocked && P.isLessonUnlocked(state, unit, li);
        const cls = done ? "done" : lUnlocked ? "active" : "locked";
        const icon = done ? "★" : lesson.kind === "phrases" ? "💬" : li + 1;
        // The single first-actionable node (first not-done, unlocked lesson of the
        // first such unit) carries the first-run pulse.
        const isCoachTarget = showCoachmark && isFirstActionableUnit && cls === "active";
        return (
          <div
            key={lesson.id}
            data-path-node
            data-next-lesson={isFirstActionableUnit && cls === "active" ? "" : undefined}
            className="relative z-[1] flex flex-col items-center"
            style={{ transform: `translateX(${OFFSETS[li % OFFSETS.length]}px)` }}
          >
            {cls === "active" && (
              <span
                className="path-pulse"
                aria-hidden
                style={{ background: `var(--${unit.color})` }}
              />
            )}
            <button
              disabled={!lUnlocked}
              onClick={() => onStart(unit, lesson)}
              aria-label={`${unit.title} ${lesson.title}${done ? " " + t("a_completed") : lUnlocked ? "" : " " + t("a_locked")}`}
              className={`relative w-[68px] h-[68px] rounded-full grid place-items-center font-display text-2xl transition active:translate-y-1.5 ${cls === "done" ? "path-node-done" : ""} ${isCoachTarget ? "anim-bob" : ""}`}
              style={
                cls === "done"
                  ? { background: "var(--gold)", color: DARK_INK, boxShadow: "0 6px 0 0 var(--gold-d)" }
                  : cls === "active"
                    ? { background: `var(--${unit.color})`, color: inkFor(unit.color), boxShadow: "0 6px 0 0 rgba(0,0,0,.18)" }
                    : { background: "var(--line)", boxShadow: "0 6px 0 0 var(--line-strong)", color: "var(--muted)", opacity: 0.85 }
              }
            >
              <span aria-hidden>{icon}</span>
            </button>
            {(cls === "active" || (lUnlocked && pending?.lesson.id === lesson.id)) && (
              <div
                className="relative mt-1.5 whitespace-nowrap text-[11px] font-extrabold tracking-wide px-2.5 py-0.5 rounded-full border-2 anim-bob"
                style={{ background: "var(--surface)", borderColor: "var(--line)", color: "var(--ink)" }}
              >
                {pending?.lesson.id === lesson.id ? tf("home_resume", { a: pending.a, b: pending.b }) : t("home_start")}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Bring the next lesson into view; a returning learner should not have to hunt for it.
function scrollToNext() {
  requestAnimationFrame(() => {
    const el = document.querySelector("[data-next-lesson]");
    if (!el) return;
    const { top, bottom } = el.getBoundingClientRect();
    if (top < 80 || bottom > window.innerHeight - 90) el.scrollIntoView?.({ block: "center" });
  });
}

// The checkpoint covers a whole section, so name its units.
const testOutLabel = (sectionIdx: number) =>
  tf("ckpt_testOut", { a: sectionIdx * SECTION_SIZE + 1, b: (sectionIdx + 1) * SECTION_SIZE });

// A checkpoint node on the path BETWEEN two sections. Passed = the section is
// cleared (its material is done, whether played or tested-out) → decorative done
// marker. Available = the learner has reached this section but not cleared it →
// a tappable "test out" gate. Locked = not reached yet. Matches the trail visuals
// (68px round node, 3D shadow) and carries a full a11y label + state.
function SectionCheckpointNode({
  sectionIdx,
  state,
  onLaunch,
}: {
  sectionIdx: number;
  state: "locked" | "available" | "passed";
  onLaunch: (sectionIdx: number) => void;
}) {
  const label =
    state === "passed"
      ? tf("ckpt_nodePassed", { n: sectionIdx + 1 })
      : state === "available"
        ? tf("ckpt_nodeAvailable", { n: sectionIdx + 1 })
        : tf("ckpt_nodeLocked", { n: sectionIdx + 1 });
  return (
    <div className="relative z-[1] flex flex-col items-center my-2">
      {state === "available" && <span className="path-pulse" aria-hidden style={{ background: "var(--sky)" }} />}
      <button
        disabled={state !== "available"}
        onClick={() => onLaunch(sectionIdx)}
        aria-label={label}
        className={`relative w-[68px] h-[68px] rounded-full grid place-items-center font-display text-2xl transition ${state === "available" ? "active:translate-y-1.5 anim-bob" : ""}`}
        style={
          state === "passed"
            ? { background: "var(--gold)", color: "#1a1205", boxShadow: "0 6px 0 0 var(--gold-d)" }
            : state === "available"
              ? { background: "var(--sky)", color: "#fff", boxShadow: "0 6px 0 0 rgba(0,0,0,.18)" }
              : { background: "var(--line)", boxShadow: "0 6px 0 0 var(--line-strong)", color: "var(--muted)", opacity: 0.85 }
        }
      >
        <span aria-hidden>{state === "passed" ? "🏆" : "🎯"}</span>
      </button>
      {state === "available" && (
        <div
          className="relative mt-1.5 whitespace-nowrap text-[11px] font-extrabold tracking-wide px-2.5 py-0.5 rounded-full border-2 anim-bob"
          style={{ background: "var(--surface)", borderColor: "var(--line)", color: "var(--sky-text)" }}
        >
          {testOutLabel(sectionIdx)}
        </div>
      )}
    </div>
  );
}

// Phrases people need before the course reaches them; each opens the phrasebook.
const TOPICS = [
  { unit: "u23", icon: "🚕", key: "topic_taxi" },
  { unit: "u19", icon: "🧺", key: "topic_market" },
  { unit: "u22", icon: "💊", key: "topic_pharmacy" },
];

function HomeImpl({
  onStart,
  onStartPractice,
  onTopic,
}: {
  onTopic?: (unitId: string) => void;
  onStart: (unit: Unit, lesson: Lesson) => void;
  // Optional: route a review session through the app's existing startPractice/
  // isReview plumbing (wired by App.tsx). When absent the CTA is hidden.
  onStartPractice?: (exercises: Exercise[]) => void;
}) {
  const { state, course, lexemeIndex, commit } = useApp();
  useEffect(scrollToNext, []);
  const pending = useMemo(() => pendingLesson(course, state.fromLang), [course, state.fromLang]);
  const stats = P.lexemeStats(state);
  const allDone = useMemo(
    () => course.units.every((u) => u.lessons.every((l) => P.isLessonDone(state, l.id))),
    [course, state],
  );

  // Today's daily-quest set (read-only derive; claiming commits through the domain).
  const questSet = useMemo(() => todaysQuests(state), [state]);
  // One-time streak-repair offer: shown as an interstitial while inside the 48h
  // window. `repairDismissed` lets the learner close it for this mount without
  // committing a dismiss (the offer persists until acted on or the window lapses).
  const repairOffered = P.canRepairStreak(state);
  const [repairDismissed, setRepairDismissed] = useState(false);

  // Notifications v2 (local, best-effort): arm the once-per-day reminder while a tab
  // stays open (a closed PWA can't self-wake without a push server — out of scope).
  // `stateRef` feeds the latest streak/due state at fire time; the effect arms once
  // on mount and cleans up its timer. No-op unless permission is already granted.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const getReminderState = (): ReminderState => {
      const s = stateRef.current;
      const today = P.systemClock.today(s.tz);
      // At risk = a live streak that hasn't been advanced today yet.
      const streakAtRisk = s.streak.current >= 1 && s.streak.lastActiveDate !== today;
      return {
        fromLang: s.fromLang,
        streakAtRisk,
        streakDays: s.streak.current,
        wordsDue: P.lexemeStats(s).due,
      };
    };
    return scheduleReminder(getReminderState);
    // Arm once per Home mount; getReminderState reads fresh state via the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build a review session from the words due now — same machinery Practice uses
  // (dueLexemes → original exercises via lexemeIndex, capped at 14).
  const reviewSession = useMemo<Exercise[]>(() => {
    if (stats.due <= 0) return [];
    const due = P.dueLexemes(state, 40);
    const seen = new Set<string>();
    const out: Exercise[] = [];
    for (const id of due) {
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
  }, [state, lexemeIndex, stats.due]);

  const noLessonsYet = Object.keys(state.completedLessons).length === 0;
  const showCoachmark = !state.tutorialSeen && noLessonsYet;
  // The single unit holding the learner's current frontier — its first active node
  // gets the coachmark pulse (so the pulse never lands on more than one node).
  const firstActionableUnitIdx = course.units.findIndex(
    (u, i) => P.isUnitUnlocked(state, course.units, i) && P.unitProgress(state, u).done < u.lessons.length,
  );

  // ---- section checkpoints ("test out") ----
  const nSections = sectionCount(course.units.length);
  // The frontier section = the one holding the learner's current unfinished unit.
  const frontierSection = firstActionableUnitIdx >= 0 ? sectionOfUnit(firstActionableUnitIdx) : -1;
  // The checkpoint currently open (as an overlay), or null. Section index.
  // A test cut off by a closed app opens again where it stopped.
  const [cutOff] = useState(() => loadCheckpoint("checkpoint"));
  const [checkpoint, setCheckpoint] = useState<number | null>(cutOff && cutOff.section < nSections ? cutOff.section : null);
  // Bumped on "Try again": a new attempt asks different questions.
  const [attempt, setAttempt] = useState(Number(cutOff?.seed.split(":")[2]) || 0);
  // Result banner after a checkpoint closes (so the learner sees the outcome on the
  // path even after the overlay dismisses). null = nothing to show.
  const [cpResult, setCpResult] = useState<{ section: number; passed: boolean } | null>(null);

  // The launch/pass/fail lifecycle for a section checkpoint. On pass we test out
  // the section (crowns without economy — the pure applyTestOut); on fail nothing
  // changes (a kind retry, no lockout timer). Both dismiss the overlay.
  const launchCheckpoint = useCallback((sectionIdx: number) => {
    setCpResult(null);
    setCheckpoint(sectionIdx);
  }, []);

  // Availability of a section's boundary checkpoint (gates section+1): available
  // once the section is reached (its first unit unlocked) but not yet cleared;
  // passed once cleared; locked before it's reached. Only sections 0..n-2 have a
  // "next" to unlock, so the last section carries no boundary checkpoint.
  const checkpointState = (sectionIdx: number): "locked" | "available" | "passed" => {
    if (isSectionCleared(state, course, sectionIdx)) return "passed";
    const firstUnitOfSection = sectionIdx * SECTION_SIZE;
    return P.isUnitUnlocked(state, course.units, firstUnitOfSection) ? "available" : "locked";
  };

  return (
    <main className="wide-narrow pb-24 pt-2">
      <h1 className="sr-only" tabIndex={-1}>{t("nav_learn")}</h1>

      {showCoachmark && (
        <Coachmark onDismiss={() => commit((d) => { d.tutorialSeen = true; })} />
      )}

      {onTopic && (
        <section className="mx-4 mb-5">
          <h2 className="text-[13px] font-extrabold mb-1.5" style={{ color: "var(--muted)" }}>{t("home_needToday")}</h2>
          <div className="flex gap-2">
            {TOPICS.map((x) => (
              <button key={x.unit} onClick={() => onTopic(x.unit)} className="flex-1 rounded-2xl border-2 px-2 py-2 text-[13px] font-extrabold" style={{ borderColor: "var(--line)", borderBottomWidth: 4, background: "var(--card)" }}>
                <span aria-hidden>{x.icon}</span> {t(x.key)}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Daily quests, once there is progress to count: before that they push the first
          lesson off the screen. */}
      {!noLessonsYet && <QuestCard set={questSet} />}

      {/* One-time streak-repair offer (48h window) — a focus-managed interstitial
          mirroring the "Streak saved ❄️" beat. Dismissible for this view. */}
      {repairOffered && !repairDismissed && (
        <RepairSheet onClose={() => setRepairDismissed(true)} />
      )}

      {allDone && (
        <section
          className="mx-4 mb-6 rounded-2xl border-2 p-5 text-center anim-pop"
          style={{ background: "var(--green-soft)", borderColor: "var(--green)", borderBottomWidth: 4 }}
        >
          <div className="text-4xl" aria-hidden>🎉</div>
          <p className="font-display font-extrabold text-lg mt-1 m-0">{t("home_courseComplete")}</p>
        </section>
      )}

      {onStartPractice && stats.due > 0 && reviewSession.length > 0 && (
        <section className="mx-4 mb-6">
          <button
            onClick={() => onStartPractice(reviewSession)}
            className="w-full rounded-2xl border-2 px-5 py-3.5 flex items-center justify-between anim-fadein-up text-left"
            style={{ background: "var(--card)", borderColor: "var(--gold)", borderBottomWidth: 4 }}
          >
            <span className="font-display font-extrabold text-[15px]">
              {tf("home_reviewCta", { n: stats.due })}
            </span>
            <span className="font-display font-extrabold text-lg" style={{ color: "var(--sky-text)" }} aria-hidden>→</span>
          </button>
        </section>
      )}

      {course.units.map((unit, ui) => {
        const unlocked = P.isUnitUnlocked(state, course.units, ui);
        const prog = P.unitProgress(state, unit);
        const headerInk = inkFor(unit.color);
        // First node of the first unlocked, unfinished unit gets the coachmark pulse.
        const isFirstActionableUnit = ui === firstActionableUnitIdx;
        const sectionIdx = sectionOfUnit(ui);
        // "Test out" shortcut on the FIRST unit header of the current frontier
        // section — only when that section has a next section to unlock and its
        // checkpoint is available (reached but not cleared).
        const showHeaderTestOut =
          sectionIdx === frontierSection &&
          sectionIdx < nSections - 1 &&
          ui === sectionIdx * SECTION_SIZE &&
          checkpointState(sectionIdx) === "available";
        // A boundary checkpoint node sits after the LAST unit of each section
        // (except the final section, which has no "next").
        const isSectionEnd = ui % SECTION_SIZE === SECTION_SIZE - 1 && sectionIdx < nSections - 1;
        return (
          <div key={unit.id}>
            <section className="mb-6 px-4 overflow-x-clip" style={{ opacity: unlocked ? 1 : 0.55 }}>
              <div
                className="rounded-2xl px-5 py-4 flex justify-between items-center"
                style={{ background: `var(--${unit.color})`, color: headerInk, boxShadow: "0 4px 0 rgba(0,0,0,.12)" }}
              >
                <div>
                  <div className="text-[11px] tracking-wider opacity-90 font-extrabold">
                    {t("home_unit")} {ui + 1}{unlocked ? "" : <span aria-hidden> 🔒</span>}
                  </div>
                  <h2 className="font-display text-xl" style={{ color: headerInk }}>{unit.title}</h2>
                  <p className="text-[13px] opacity-95 font-bold m-0">{pick(unit.subtitle, unit.subtitleRu)}</p>
                </div>
                <div className="rounded-full p-1" style={{ background: "rgba(255,255,255,.22)" }}>
                  <HeaderRing pct={prog.pct} ink={headerInk}>
                    {prog.done}/{prog.total}
                  </HeaderRing>
                </div>
              </div>

              {unlocked && !noLessonsYet && (
                <p className="text-[13px] mt-2 mb-1" style={{ color: "var(--muted)" }}>
                  💡 {pick(unit.grammar, unit.grammarRu)}
                </p>
              )}

              {showHeaderTestOut && (
                <div>
                <button
                  onClick={() => launchCheckpoint(sectionIdx)}
                  className="relative after:absolute after:-inset-y-2 after:inset-x-0 mt-1 mb-1 inline-flex items-center gap-1.5 rounded-full border-2 px-3 py-1 text-[12px] font-extrabold"
                  style={{ borderColor: "var(--sky)", background: "var(--card)", color: "var(--sky-text)" }}
                >
                  🎯 {testOutLabel(sectionIdx)}
                </button>
                <span className="block text-[11px]" style={{ color: "var(--muted)" }}>
                  {tf("ckpt_rule", { n: CHECKPOINT_ITEMS, k: passThreshold(CHECKPOINT_ITEMS) })}
                </span>
                </div>
              )}

              <UnitNodes
                unit={unit}
                unlocked={unlocked}
                showCoachmark={showCoachmark}
                isFirstActionableUnit={isFirstActionableUnit}
                frontier={prog.done}
                pending={pending}
                onStart={onStart}
              />
            </section>

            {isSectionEnd && (
              <div className="px-4 -mt-2 mb-6 flex flex-col items-center">
                <SectionCheckpointNode
                  sectionIdx={sectionIdx}
                  state={checkpointState(sectionIdx)}
                  onLaunch={launchCheckpoint}
                />
                {cpResult?.section === sectionIdx && (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-2 rounded-2xl border-2 px-4 py-2 text-[13px] font-bold text-center anim-pop max-w-[20rem]"
                    style={{
                      borderColor: cpResult.passed ? "var(--green)" : "var(--line)",
                      background: cpResult.passed ? "var(--green-soft)" : "var(--card)",
                      color: cpResult.passed ? "var(--green-text)" : "var(--muted)",
                    }}
                  >
                    {cpResult.passed ? t("ckpt_passTitle") : t("ckpt_failTitle")}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {checkpoint !== null && (
        <CheckpointPlayer
          key={`checkpoint-${checkpoint}-${attempt}`}
          items={buildCheckpointItems(course, checkpoint, `checkpoint:${checkpoint}:${attempt}`)}
          seed={`checkpoint:${checkpoint}:${attempt}`}
          sectionIdx={checkpoint}
          variant="checkpoint"
          onExit={() => setCheckpoint(null)}
          onDone={(passed) => {
            const section = checkpoint;
            if (!passed) {
              setAttempt((n) => n + 1);
              return;
            }
            commit((d) => applyTestOut(d, course, section));
            // Analytics: WF03 reserved placement_* but not checkpoint_* in the union
            // (analytics.ts is not owned here). Reuse placement_complete with the
            // section as the level so pass/skip-ahead is at least countable; a
            // dedicated checkpoint_passed/failed event is a WF03 follow-up.
            // TODO(WF03): add { name: "checkpoint_passed"/"checkpoint_failed"; section }
            // to the AnalyticsEvent union and swap this call to it.
            track({ name: "placement_complete", level: section + 1 });
            setCpResult({ section, passed });
            scrollToNext();
            setCheckpoint(null);
          }}
        />
      )}
    </main>
  );
}

export const Home = memo(HomeImpl);
