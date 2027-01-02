/* eslint-disable react-refresh/only-export-components */
// AppStore — React context wrapping immutable course + mutable progress.
// State changes go through commit(mutator): clone -> mutate via PURE progress
// fns -> setState -> persist. Fixes the v1 global-mutable-state + re-render gap.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from "react";
import type { Course, Exercise, LexemeId, ProgressState } from "../domain/types";
import * as P from "../domain/progress";
import { buildLexemeIndex } from "../domain/generate";
import { getCourse } from "../domain/content";
import { prefs } from "../domain/prefs";
import { i18n, t } from "../domain/i18n";
import { loadProgress, saveProgress, clearProgress, resetState } from "./storage";
import { useCloudSync, useNoCloud, type CloudSync } from "./useCloudSync";
import { CLOUD } from "../lib/config";
import { clearLesson } from "../lib/lessonSave";
import { syncNativeReminder } from "../lib/native";
import { initAnalytics, track, cohortDay, trackActiveDay } from "../lib/analytics";

interface AppContextValue {
  state: ProgressState;
  course: Course;
  lexemeIndex: Map<LexemeId, Exercise[]>;
  commit: <T>(mutator: (draft: ProgressState) => T) => T;
  resetAll: () => void;
  cloud: CloudSync | null; // null in builds without cloud keys
}

const AppContext = createContext<AppContextValue | null>(null);

// Chosen once at module level, so hook order never changes between renders.
const useCloud = CLOUD ? useCloudSync : useNoCloud;

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, render] = useState<ProgressState>(() => {
    const loaded = loadProgress();
    // Prime the i18n singleton from the persisted language SYNCHRONOUSLY, during
    // this initializer (which runs before children render), so the very FIRST
    // paint of Onboarding/Home uses the correct language.
    i18n.lang = loaded.fromLang;
    return loaded;
  });
  // The latest state, ahead of the render. React runs an updater at once only when no other
  // change is waiting, so a result read from inside one could be undefined: the lesson then
  // did not finish and its last button stopped working.
  const latest = useRef(state);
  const setState = useCallback((next: SetStateAction<ProgressState>) => {
    latest.current = typeof next === "function" ? next(latest.current) : next;
    render(latest.current);
  }, []);
  // Persistence-failure surface: when a write is dropped (Safari Private Mode /
  // quota exhausted) saveProgress returns false. Show a one-time dismissible,
  // non-blocking bar so the user knows this session may not survive a reload,
  // instead of silently losing progress. `persistFailedRef` makes the flip
  // idempotent — subsequent failing writes don't re-render or un-dismiss the bar.
  const [persistenceFailed, setPersistenceFailed] = useState(false);
  const [persistDismissed, setPersistDismissed] = useState(false);
  const persistFailedRef = useRef(false);
  // Module-level language bridge for pure t()/pick() - mirrors the `prefs` bridge below.
  // Set during render: an effect would run after the children have already rendered
  // in the old language, and nothing would render them again.
  i18n.lang = state.fromLang;
  const course = useMemo(() => getCourse(state.fromLang), [state.fromLang]);
  const lexemeIndex = useMemo(() => buildLexemeIndex(course), [course]);

  // mirror settings into the non-React prefs bridge + body class
  useEffect(() => {
    prefs.soundEnabled = state.settings.soundEnabled;
    prefs.reduceMotion = state.settings.reduceMotion;
    if (typeof document !== "undefined") {
      document.body.classList.toggle("reduce-motion", state.settings.reduceMotion);
    }
  }, [state.settings.soundEnabled, state.settings.reduceMotion]);

  // Keep <html lang> in sync with the active communication language.
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.lang = state.fromLang;
    }
  }, [state.fromLang]);

  // Persist progress whenever state changes. Kept OUT of the setState updater so
  // the updater stays pure (no double-write under StrictMode); also covers the
  // reconcile tick + resetAll. On the FIRST dropped write, raise the
  // persistence-failure flag (once) so the bar below can warn the user.
  useEffect(() => {
    const ok = saveProgress(state);
    if (!ok && !persistFailedRef.current) {
      persistFailedRef.current = true;
      setPersistenceFailed(true);
    }
  }, [state]);

  // iOS app: re-plan the daily reminder from the latest state (no-op on the web).
  // Keyed on the few inputs of the plan, not on every state change.
  const practicedToday = state.streak.lastActiveDate === P.systemClock.today(state.tz);
  const wordsDue = P.lexemeStats(state).due;
  useEffect(() => {
    syncNativeReminder({
      fromLang: state.fromLang,
      streakAtRisk: state.streak.current >= 1 && !practicedToday,
      streakDays: state.streak.current,
      wordsDue,
      practicedToday,
    });
  }, [state.fromLang, state.streak, practicedToday, wordsDue]);

  const commit = useCallback(<T,>(mutator: (draft: ProgressState) => T): T => {
    const draft: ProgressState = structuredClone(latest.current);
    const result = mutator(draft);
    setState(draft); // persistence happens in an effect keyed on `state`
    return result;
  }, [setState]);

  // Fold elapsed real time into hearts/streak/today-XP while the tab stays open:
  // a periodic tick plus a refresh when the tab becomes visible again. reconcile
  // is pure/idempotent, so re-running it is safe.
  useEffect(() => {
    const tick = () => commit((d) => P.reconcile(d));
    const id = setInterval(tick, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [commit]);

  // Analytics boot (privacy-first, opt-out-gated, no-op when env unset): register
  // the online-flush listener and record one `app_open` with the local cohort day
  // (D1/D7 retention proxy). Once per app boot; swallows all errors internally.
  useEffect(() => {
    const cleanup = initAnalytics();
    track({ name: "app_open", cohortDay: cohortDay() });
    trackActiveDay();
    return cleanup;
  }, []);

  const cloud = useCloud(state, setState);
  const signedIn = cloud?.signedIn ?? false;

  const resetAll = useCallback(() => {
    clearProgress();
    clearLesson();
    setState((prev) => resetState(prev, signedIn));
  }, [setState, signedIn]);

  const value = useMemo<AppContextValue>(
    () => ({ state, course, lexemeIndex, commit, resetAll, cloud }),
    [state, course, lexemeIndex, commit, resetAll, cloud],
  );

  return (
    <AppContext.Provider value={value}>
      {persistenceFailed && !persistDismissed && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed inset-x-0 top-0 z-50 flex items-start gap-3 px-4 py-3 text-sm font-medium"
          style={{
            // Solid danger fill — the token comment notes white text clears AA
            // here in both light and dark, unlike the dark-mode -soft variant.
            background: "var(--danger)",
            color: "#fff",
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.75rem)",
          }}
        >
          <span className="flex-1 min-w-0">{t("eb_persistFailed", state.fromLang)}</span>
          <button
            type="button"
            onClick={() => setPersistDismissed(true)}
            aria-label={t("eb_dismiss", state.fromLang)}
            className="shrink-0 -mt-0.5 px-2 text-lg leading-none font-bold"
            style={{ color: "inherit" }}
          >
            ×
          </button>
        </div>
      )}
      {CLOUD && cloud?.notice && (
        <div
          role="status"
          className="fixed inset-x-0 top-0 z-50 flex items-start gap-3 px-4 py-2 text-sm font-medium border-b-2"
          style={{
            background: "var(--card)",
            borderColor: "var(--line)",
            color: "var(--ink)",
            paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.5rem)",
          }}
        >
          <span className="flex-1 min-w-0 self-center">{t(`acct_${cloud.notice}`, state.fromLang)}</span>
          <button
            type="button"
            onClick={cloud.dismissNotice}
            aria-label={t("eb_dismiss", state.fromLang)}
            className="shrink-0 min-w-[44px] min-h-[44px] text-lg font-bold"
          >
            ×
          </button>
        </div>
      )}
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
