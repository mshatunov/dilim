import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppProvider, useApp } from "./store/AppStore";
import { t } from "./domain/i18n";
import type { Exercise, Lesson, LessonResult, Unit, VocabItem } from "./domain/types";
import { Hud, BottomNav, type Tab } from "./components/Chrome";
import { FeedbackTab } from "./components/FeedbackTab";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { applyTheme } from "./lib/theme";
import { withTransition } from "./lib/transitions";
import { track } from "./lib/analytics";
import { CLOUD } from "./lib/config";
import { pendingInvite } from "./lib/family";
import { loadCheckpoint, pendingLesson, pendingPractice, PRACTICE_ID } from "./lib/lessonSave";
import { Onboarding } from "./screens/Onboarding";
import { Complete } from "./screens/Complete";

// Code-split the heavy/deferrable surfaces. A failed dynamic import (stale chunk
// after a deploy purges the old precache, or a flaky/offline network) is retried
// once, then — if still failing — triggers a single full reload so the freshly
// fetched HTML references chunk hashes that actually exist. The boundary around
// <Suspense> keeps the rejection from blanking the whole app in the meantime.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function lazyChunk<M extends { default: React.ComponentType<any> }>(load: () => Promise<M>) {
  return lazy(() =>
    load().catch(() =>
      load().catch((err) => {
        if (!sessionStorage.getItem("chunkReloaded")) {
          sessionStorage.setItem("chunkReloaded", "1");
          location.reload();
          // Hold Suspense pending through the reload instead of surfacing the error.
          return new Promise<M>(() => {});
        }
        throw err;
      }),
    ),
  );
}

// Route-split the tab screens AND the lesson runtime (LessonPlayer pulls in
// ExerciseView/MistakesReview/TipsPanel/grade/effects — only needed once a lesson
// actually starts, not on the home paint).
const Home = lazyChunk(() => import("./screens/Home").then((m) => ({ default: m.Home })));
const ProgressMap = lazyChunk(() => import("./screens/ProgressMap").then((m) => ({ default: m.ProgressMap })));
const Practice = lazyChunk(() => import("./screens/Practice").then((m) => ({ default: m.Practice })));
const Words = lazyChunk(() => import("./screens/Words").then((m) => ({ default: m.Words })));
const Profile = lazyChunk(() => import("./screens/Profile").then((m) => ({ default: m.Profile })));
const LessonPlayer = lazyChunk(() => import("./components/LessonPlayer").then((m) => ({ default: m.LessonPlayer })));

type Route =
  | { name: "onboarding" }
  | { name: "tab"; tab: Tab; topic?: string }
  | { name: "lesson"; lesson: Lesson; exercises?: Exercise[]; isReview: boolean }
  | { name: "complete"; result: LessonResult; accuracy: number; isReview: boolean; unlocked: string[]; words: VocabItem[] };

// A family invitation is accepted in Profile.
const startTab = (): Tab => (CLOUD && pendingInvite() ? "profile" : "home");

const practiceRoute = (exercises: Exercise[]): Route => ({
  name: "lesson",
  lesson: { id: PRACTICE_ID, unitId: "", index: 0, title: "Practice", kind: "phrases", estimatedMinutes: 4, newWords: [], exercises },
  exercises,
  isReview: true,
});

const Loading = () => (
  <div className="min-h-[60dvh] grid place-items-center" style={{ color: "var(--muted)" }} role="status">
    <div className="flex flex-col items-center gap-2">
      <div className="anim-floaty text-4xl" aria-hidden>🍎</div>
      <span className="text-sm">{t("app_loading")}</span>
    </div>
  </div>
);

// Focus the destination heading once it actually exists in the DOM. Because the tab
// screens are lazy, the heading may not have committed one frame after setRoute, so
// a single rAF can miss it (focus silently drops to <body>). Retry across a short
// window and focus the moment the (tabIndex={-1}) h1 mounts.
function focusHeadingWhenReady() {
  let tries = 0;
  const tick = () => {
    const h = document.querySelector("main h1") as HTMLElement | null;
    if (h) {
      h.focus({ preventScroll: true }); // Home scrolls itself to the next lesson
      return;
    }
    if (tries++ < 30) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function Shell() {
  const { state, course } = useApp();
  const [route, setRoute] = useState<Route>(() => {
    if (!state.onboarded) return { name: "onboarding" };
    // iOS drops a backgrounded app, and an update reloads it: go back into the lesson.
    if (loadCheckpoint("placement")) return { name: "onboarding" };
    if (loadCheckpoint("checkpoint")) return { name: "tab", tab: "home" }; // Home reopens it
    const lesson = pendingLesson(course, state.fromLang);
    const practice = pendingPractice(course, state.fromLang);
    if (practice?.auto && !(lesson?.auto && lesson.at > practice.at)) return practiceRoute(practice.exercises);
    return lesson?.auto ? { name: "lesson", lesson: lesson.lesson, isReview: false } : { name: "tab", tab: startTab() };
  });
  const returningFromLesson = useRef(false);

  useLayoutEffect(() => {
    applyTheme(state.theme);
    if (state.theme !== "system") return;
    // "Auto" follows the phone when it switches between light and dark.
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const sync = () => applyTheme("system");
    mq?.addEventListener?.("change", sync);
    return () => mq?.removeEventListener?.("change", sync);
  }, [state.theme]);

  // Keep the browser-tab / installed-PWA title in the chosen communication language.
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = state.fromLang === "ru" ? "Dilim · Азербайджанский" : "Dilim · Learn Azerbaijani";
    }
  }, [state.fromLang]);

  // Restore keyboard focus to the destination heading ONLY when returning from a
  // lesson (context was lost). Never on initial load or normal tab clicks. Lazy-aware:
  // waits for the suspended screen to commit before focusing.
  useEffect(() => {
    if (route.name === "tab" && returningFromLesson.current) {
      returningFromLesson.current = false;
      focusHeadingWhenReady();
    }
  }, [route]);

  // Anonymous telemetry: the Words screen was opened. Keyed on the active tab so it
  // fires once per entry (not per render) — the dep only changes on a tab switch.
  const activeTab = route.name === "tab" ? route.tab : null;
  // The page itself scrolls, so each tab must start at its own top. Runs before the
  // screens' effects: Home then scrolls on to the next lesson.
  useLayoutEffect(() => {
    if (activeTab) window.scrollTo(0, 0);
  }, [activeTab]);
  useEffect(() => {
    if (activeTab === "words") track({ name: "words_screen_open" });
  }, [activeTab]);

  if (route.name === "onboarding") {
    return <Onboarding onDone={() => setRoute({ name: "tab", tab: startTab() })} />;
  }

  if (route.name === "lesson") {
    return (
      <Suspense fallback={<Loading />}>
        <LessonPlayer
          lesson={route.lesson}
          exercises={route.exercises}
          isReview={route.isReview}
          onExit={() => {
            returningFromLesson.current = true;
            withTransition(() => setRoute({ name: "tab", tab: route.isReview ? "practice" : "home" }));
          }}
          onComplete={(result: LessonResult, accuracy: number, unlocked: string[]) =>
            withTransition(() =>
              setRoute({ name: "complete", result, accuracy, isReview: route.isReview, unlocked, words: route.lesson.newWords }),
            )
          }
        />
      </Suspense>
    );
  }

  if (route.name === "complete") {
    return (
      <Complete
        result={route.result}
        accuracy={route.accuracy}
        isReview={route.isReview}
        unlocked={route.unlocked}
        words={route.words}
        onContinue={() => {
          returningFromLesson.current = true;
          withTransition(() => setRoute({ name: "tab", tab: route.isReview ? "practice" : "home" }));
        }}
      />
    );
  }

  const startLesson = (_unit: Unit, lesson: Lesson) =>
    withTransition(() => setRoute({ name: "lesson", lesson, isReview: false }));
  const startPractice = (exercises: Exercise[]) =>
    withTransition(() => setRoute(practiceRoute(exercises)));

  const go = (tab: Tab) => withTransition(() => setRoute({ name: "tab", tab }));
  const openTopic = (topic: string) => withTransition(() => setRoute({ name: "tab", tab: "words", topic }));

  // The outer .app-shell paints the branded ambient backdrop on wide viewports
  // (WF5, via a position:fixed ::before — so it never becomes a containing block
  // for the fixed BottomNav below). .app-frame gets the device-frame elevation
  // above ~520px; mobile stays full-bleed. See index.css § WF5.
  return (
    <div className="app-shell">
      <div className="app-frame max-w-[480px] mx-auto min-h-dvh" style={{ background: "var(--surface)" }}>
        <Hud onNav={go} />
        <FeedbackTab page={route.tab} />
        <ErrorBoundary
          resetKey={route.tab}
          fallback={(_err, _reset) => (
            <div className="min-h-[60dvh] grid place-items-center text-center px-6" role="alert">
              <div className="flex flex-col items-center gap-3">
                <div className="text-5xl" aria-hidden>😣</div>
                <h1 className="font-display text-2xl">{t("eb_title")}</h1>
                <p className="text-sm" style={{ color: "var(--muted)" }}>{t("eb_msg")}</p>
                <button
                  onClick={() => location.reload()}
                  className="btn3d mt-2 px-6 py-3 uppercase"
                  style={{ background: "var(--green-d)", boxShadow: "0 4px 0 0 color-mix(in srgb, var(--green-d) 80%, black)", color: "#fff" }}
                >
                  {t("eb_retry")}
                </button>
              </div>
            </div>
          )}
        >
          <Suspense fallback={<Loading />}>
            {route.tab === "home" && <Home onStart={startLesson} onStartPractice={startPractice} onTopic={openTopic} />}
            {route.tab === "map" && <ProgressMap onStartPractice={startPractice} />}
            {route.tab === "practice" && <Practice onStart={startPractice} onForward={() => go("home")} />}
            {route.tab === "words" && <Words key={route.topic ?? ""} topic={route.topic} />}
            {route.tab === "profile" && <Profile />}
          </Suspense>
        </ErrorBoundary>
      </div>
      <BottomNav active={route.tab} onNav={go} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <Shell />
      </AppProvider>
    </ErrorBoundary>
  );
}
