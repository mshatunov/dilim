import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { LessonResult, ProgressState, VocabItem } from "../domain/types";
import { BADGES } from "../domain/achievements";
import * as P from "../domain/progress";
import { useApp } from "../store/AppStore";
import { speak } from "../domain/audio";
import { t, tf, pick } from "../domain/i18n";
import { track } from "../lib/analytics";
import { enableNativeReminder, isNative, nativeReminderOn, nativeShare } from "../lib/native";
import { Mascot } from "../components/Mascot";
import { FEEDBACK_AVAILABLE } from "../lib/config";
import { FeedbackSheet } from "../components/FeedbackSheet";
import { IosInstallHint } from "../components/IosInstallHint";
import { Button } from "../components/ui";

// `beforeinstallprompt` fires once, early, on the window — capture it globally so a
// Complete screen mounted later can still offer "Add to home screen". Chromium-only;
// feature-detected at use, degrades to notification-only / nothing elsewhere.
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
let deferredInstall: InstallPromptEvent | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstall = e as InstallPromptEvent;
  });
  // The OS fired the PWA install (from our prompt OR the browser's own UI). Record
  // it once, anonymously — this is the true "installed" signal, not a button click.
  window.addEventListener("appinstalled", () => track({ name: "install_pwa" }));
}

// Progress toward the nearest not-yet-earned badge. Thresholds mirror achievements.ts
// (numeric badges only; lesson_ace is event-driven and has no countable progress).
function nextBadgeProgress(s: ProgressState) {
  const crownsTotal = Object.values(s.completedLessons).reduce((a, b) => a + b, 0);
  const learned = P.lexemeStats(s).learned;
  const targets: Record<string, { cur: number; target: number }> = {
    first_lesson: { cur: crownsTotal, target: 1 },
    streak_3: { cur: s.streak.longest, target: 3 },
    streak_7: { cur: s.streak.longest, target: 7 },
    streak_30: { cur: s.streak.longest, target: 30 },
    learned_25: { cur: learned, target: 25 },
    learned_100: { cur: learned, target: 100 },
    crowns_10: { cur: crownsTotal, target: 10 },
    xp_100: { cur: s.xp.total, target: 100 },
    xp_500: { cur: s.xp.total, target: 500 },
  };
  // Nearest unearned badge by smallest remaining count.
  let best: { badge: (typeof BADGES)[number]; cur: number; target: number } | null = null;
  for (const b of BADGES) {
    const tgt = targets[b.id];
    if (!tgt || tgt.cur >= tgt.target) continue;
    const remaining = tgt.target - tgt.cur;
    if (!best || remaining < best.target - best.cur) best = { badge: b, cur: tgt.cur, target: tgt.target };
  }
  return best;
}

function CompleteImpl({
  result,
  accuracy,
  isReview,
  unlocked = [],
  words = [],
  onContinue,
}: {
  result: LessonResult;
  accuracy: number;
  isReview: boolean;
  unlocked?: string[];
  words?: VocabItem[];
  onContinue: () => void;
}) {
  const { state, course } = useApp();
  const newBadges = BADGES.filter((b) => unlocked.includes(b.id));
  // A failed (out-of-hearts) attempt earns no progress — show a "try again" state
  // rather than the success copy. `failed` rides along on the result (set by
  // completeLesson) without altering the shared LessonResult shape.
  const failed = !isReview && (result as { failed?: boolean }).failed === true;
  // Set by advanceStreak (via completeLesson) when a missed day was bridged by a
  // freeze on this completion — surfaces the loss-aversion "streak saved" payoff.
  const freezeConsumed = !isReview && !failed && (result as { freezeConsumed?: boolean }).freezeConsumed === true;
  // "First lesson ever" = exactly one lesson-completion recorded — the moment to
  // offer a return hook (daily reminder + install).
  const isFirstLesson = !isReview && !failed && Object.values(state.completedLessons).reduce((a, b) => a + b, 0) === 1;
  // A genuine milestone (a badge just unlocked) earns a share affordance.
  const milestone = !failed && newBadges.length > 0;
  const nextBadge = useMemo(() => (failed ? null : nextBadgeProgress(state)), [state, failed]);

  const [chestOpen, setChestOpen] = useState(false);
  const [streakBanner, setStreakBanner] = useState(freezeConsumed);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // Count of FULLY-completed units — the coarse context the feedback sheet attaches
  // (no progress dump, no ids). Derived once from the immutable course + state.
  const unitsCompleted = useMemo(
    () => course.units.filter((u) => u.lessons.every((l) => P.isLessonDone(state, l.id))).length,
    [course, state],
  );

  // A freeze-saved interstitial leads the screen briefly, then reveals the result.
  useEffect(() => {
    if (!streakBanner) return;
    const id = setTimeout(() => setStreakBanner(false), 1900);
    return () => clearTimeout(id);
  }, [streakBanner]);

  if (streakBanner) {
    return (
      <div className="max-w-[480px] mx-auto min-h-dvh flex flex-col items-center justify-center text-center px-6 pt-[max(0px,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(0px,calc(env(safe-area-inset-bottom)+0.75rem))] gap-3">
        <div className="text-6xl anim-pop" aria-hidden>❄️</div>
        <h1 className="font-display text-2xl anim-fadein">{t("hearts_savedFreeze")}</h1>
        <Button block size="lg" className="mt-4" onClick={() => setStreakBanner(false)}>{t("cp_continue")}</Button>
      </div>
    );
  }

  return (
    <main className="max-w-[480px] mx-auto min-h-dvh flex flex-col items-center justify-center text-center px-6 pt-[max(0px,calc(env(safe-area-inset-top)+0.75rem))] pb-[max(0px,calc(env(safe-area-inset-bottom)+0.75rem))] gap-3">
      <Mascot size={120} mood={failed ? "neutral" : "cheer"} />
      <h1 className="font-display text-3xl">{failed ? t("cp_lessonFailed") : isReview ? t("cp_practiceDone") : t("cp_lessonDone")}</h1>

      {!failed && words.length > 0 && (
        <section className="w-full text-left">
          <h2 className="font-display text-base mb-1 text-center">{t("cp_youCanSay")}</h2>
          <ul className="list-none m-0 p-0 rounded-2xl border-2" style={{ borderColor: "var(--line)", background: "var(--card)" }}>
            {words.map((w) => (
              <li key={w.az}>
                <button onClick={() => speak(w.az)} className="w-full min-h-[44px] flex items-center gap-2 px-4 py-2 text-left text-sm">
                  <span lang="az" className="font-extrabold">{w.az}</span>
                  <span className="flex-1" style={{ color: "var(--muted)" }}>{pick(w.en, w.ru)}</span>
                  <span aria-hidden>🔊</span>
                </button>
              </li>
            ))}
          </ul>
          {isFirstLesson && <p className="text-[13px] text-center mt-2 mb-0" style={{ color: "var(--muted)" }}>{t("cp_tomorrow")}</p>}
        </section>
      )}

      <div className="flex gap-2.5 w-full my-2">
        <StatTile label={t("cp_totalXp")} value={`+${result.gained}`} tone="gold" i={0} />
        <StatTile label={t("cp_accuracy")} value={`${accuracy}%`} tone="green" i={1} />
        <StatTile label={t("cp_streak")} value={`🔥 ${result.streak}`} tone="gold" i={2} />
      </div>

      {result.goalJustMet && (
        chestOpen ? (
          <div
            className="w-full rounded-xl border-2 px-4 py-2.5 font-extrabold anim-pop relative overflow-visible"
            style={{ background: "var(--gold-soft)", borderColor: "var(--gold)", color: "var(--gold-text)" }}
          >
            {t("cp_goalReached")}
            <GemFly />
          </div>
        ) : (
          <button
            onClick={() => setChestOpen(true)}
            className="w-full rounded-xl border-2 px-4 py-3 font-extrabold anim-bob flex items-center justify-center gap-2"
            style={{ background: "var(--gold-soft)", borderColor: "var(--gold)", color: "var(--gold-text)" }}
            aria-label={t("cp_openChest")}
          >
            <span className="text-xl" aria-hidden>🎁</span> {t("cp_openChest")}
          </button>
        )
      )}

      {newBadges.length > 0 && (
        <div className="w-full">
          <div className="text-[11px] uppercase tracking-wide mb-1" style={{ color: "var(--muted)" }}>{newBadges.length > 1 ? t("cp_newBadges") : t("cp_newBadge")}</div>
          <div className="flex flex-wrap gap-2 justify-center">
            {newBadges.map((b) => (
              <div key={b.id} className="rounded-xl border-2 px-3 py-2 anim-pop flex items-center gap-2" style={{ borderColor: "var(--gold)", background: "var(--card)", borderBottomWidth: 4 }}>
                <span className="text-2xl" aria-hidden>{b.emoji}</span>
                <div className="text-left">
                  <div className="font-extrabold text-sm">{pick(b.label, b.labelRu)}</div>
                  <div className="text-[11px]" style={{ color: "var(--muted)" }}>{pick(b.desc, b.descRu)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Progress to the nearest unearned badge — turns badges into near-term goals. */}
      {nextBadge && newBadges.length === 0 && (
        <div className="w-full rounded-xl border-2 px-4 py-2.5 anim-fadein-up" style={{ borderColor: "var(--line)", background: "var(--card)" }}>
          <div className="flex items-center gap-2 text-left">
            <span className="text-xl grayscale" aria-hidden>{nextBadge.badge.emoji}</span>
            <div className="flex-1 min-w-0">
              <div className="text-[12px] font-extrabold truncate">{pick(nextBadge.badge.label, nextBadge.badge.labelRu)}</div>
              <div className="h-1.5 rounded-full overflow-hidden mt-1" style={{ background: "var(--line)" }}>
                <div className="h-full rounded-full" style={{ width: `${Math.round((nextBadge.cur / nextBadge.target) * 100)}%`, background: "var(--gold)" }} />
              </div>
            </div>
            <span className="text-[12px] font-extrabold tabular-nums" style={{ color: "var(--muted)" }}>{nextBadge.cur}/{nextBadge.target}</span>
          </div>
        </div>
      )}

      {!isReview && !failed && result.crowns > 1 && (
        <div className="text-sm" style={{ color: "var(--muted)" }}>👑 {tf("cp_crown", { n: result.crowns })}</div>
      )}

      {isFirstLesson && <RetentionCard streak={result.streak} />}

      {/* iOS Safari can't use RetentionCard's install button (no beforeinstallprompt),
          so at the same peak-motivation moment show the manual Add-to-Home-Screen guide.
          Self-gates to iOS-Safari-not-installed and renders nothing anywhere else. */}
      {isFirstLesson && <IosInstallHint />}

      {milestone && <ShareButton streak={result.streak} badgeEmoji={newBadges[0]?.emoji} />}

      {/* Rewards and hints can push it below the fold, so it stays at the bottom edge. */}
      <div className="sticky bottom-0 z-10 w-full pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]" style={{ background: "var(--bg)" }}>
        <Button block size="lg" onClick={onContinue}>{failed ? t("cp_tryAgain") : t("cp_continue")}</Button>
      </div>

      {/* Subtle, post-lesson feedback affordance — no-account "report a problem /
          suggest" (WF03). Kept low-key so it never competes with the reward beats. */}
      {FEEDBACK_AVAILABLE && <button
        onClick={() => { track({ name: "feedback_open" }); setFeedbackOpen(true); }}
        className="min-h-[44px] text-[12px] font-extrabold underline underline-offset-2 mt-1 py-1"
        style={{ color: "var(--muted)" }}
      >
        {t("fb_open")}
      </button>}

      {feedbackOpen && <FeedbackSheet unitsCompleted={unitsCompleted} onClose={() => setFeedbackOpen(false)} />}
    </main>
  );
}

// A single gem that flies up out of the opened chest toward the HUD. Mounts at
// rest, then flips to the flown state on the next frame so the CSS transition
// plays once. Decorative + aria-hidden; reduce-motion zeroes the duration so it
// simply isn't seen, never blocking anything.
function GemFly() {
  const [flown, setFlown] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setFlown(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return (
    <span
      aria-hidden
      className="absolute left-1/2 text-2xl pointer-events-none"
      style={{
        top: 0,
        transition: "transform .9s cubic-bezier(.4,0,.2,1), opacity .9s ease",
        transform: flown ? "translate(-50%, -200px) scale(1.4)" : "translate(-50%, 0) scale(1)",
        opacity: flown ? 0 : 1,
      }}
    >
      💎
    </span>
  );
}

// Return hook after the first lesson: opt-in daily reminder (Notification API) +
// PWA install. Feature-detected — degrades to install-only where notifications are
// unsupported (iOS Safari PWAs), and hides entirely if neither is available.
function RetentionCard({ streak }: { streak: number }) {
  const [dismissed, setDismissed] = useState(false);
  // A browser can only remind while the tab is open, so only the app offers reminders.
  const canNotify = isNative() && !nativeReminderOn();
  const [canInstall, setCanInstall] = useState(deferredInstall != null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPrompt = () => setCanInstall(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (dismissed || (!canNotify && !canInstall)) return null;

  const askNotify = async () => {
    try {
      const granted = await enableNativeReminder();
      track({ name: "notification_optin", granted });
    } catch {
      /* ignore */
    }
    setDismissed(true);
  };
  const doInstall = async () => {
    try {
      await deferredInstall?.prompt();
      await deferredInstall?.userChoice;
    } catch {
      /* ignore */
    }
    deferredInstall = null;
    setDismissed(true);
  };

  return (
    <div className="w-full rounded-2xl border-2 px-4 py-3 anim-fadein-up text-left" style={{ borderColor: "var(--brand)", background: "var(--card)", borderBottomWidth: 4 }}>
      <div className="font-extrabold text-sm">{t(canNotify ? "cp_remindTitle" : "cp_installTitle")}</div>
      <div className="text-[12px] mt-0.5" style={{ color: "var(--muted)" }}>{tf("cp_streakKeep", { n: streak })}</div>
      <div className="flex flex-col gap-2 mt-2.5">
        {canNotify && <Button block onClick={askNotify}>{t("cp_remindCta")}</Button>}
        {canInstall && <Button block variant="ghost" onClick={doInstall}>{t("cp_installCta")}</Button>}
        <button onClick={() => setDismissed(true)} className="min-h-[44px] text-[12px] font-extrabold py-1" style={{ color: "var(--muted)" }}>{t("cp_maybeLater")}</button>
      </div>
    </div>
  );
}

// Share a branded milestone card: render Nar + streak to an offscreen canvas, then
// navigator.share({files}) where supported; otherwise download the PNG. No backend.
function ShareButton({ streak, badgeEmoji }: { streak: number; badgeEmoji?: string }) {
  const busy = useRef(false);

  const drawCard = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const w = 600;
      const h = 315;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(null);
      // Brand backdrop.
      ctx.fillStyle = "#c0143c";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "rgba(255,255,255,.08)";
      ctx.beginPath();
      ctx.arc(w - 70, 70, 140, 0, Math.PI * 2);
      ctx.fill();
      // Pomegranate emoji as the mark, streak headline, brand line.
      ctx.textAlign = "center";
      ctx.fillStyle = "#fff";
      ctx.font = "96px serif";
      ctx.fillText(badgeEmoji || "🍎", w / 2, 130);
      ctx.font = "bold 44px sans-serif";
      ctx.fillText(tf("share_streak", { n: streak }), w / 2, 205);
      ctx.font = "600 24px sans-serif";
      ctx.fillStyle = "rgba(255,255,255,.92)";
      ctx.fillText(t("share_text"), w / 2, 255);
      canvas.toBlob((b) => resolve(b), "image/png");
    });

  const onShare = async () => {
    if (busy.current) return;
    busy.current = true;
    track({ name: "share_card", kind: "milestone" });
    try {
      const blob = await drawCard();
      if (!blob) return;
      if (await nativeShare(blob, t("share_text"))) return;
      const file = new File([blob], "dilim-streak.png", { type: "image/png" });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.share && nav.canShare?.({ files: [file] })) {
        await nav.share({ files: [file], text: t("share_text") });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "dilim-streak.png";
        a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      /* user cancelled or unsupported — no-op */
    } finally {
      busy.current = false;
    }
  };

  return (
    <Button block variant="ghost" className="mt-1" onClick={onShare}>📤 {t("share_cta")}</Button>
  );
}

function StatTile({ label, value, tone, i = 0 }: { label: string; value: string; tone: "gold" | "green"; i?: number }) {
  const color = tone === "gold" ? "var(--gold-text)" : "var(--green-text)";
  const border = tone === "gold" ? "var(--gold)" : "var(--green)";
  return (
    <div className="flex-1 rounded-2xl border-2 p-3 anim-fadein-up" aria-label={`${label}: ${value}`} style={{ background: "var(--card)", borderColor: border, borderBottomWidth: 4, ["--i" as string]: i } as React.CSSProperties}>
      <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{label}</div>
      <div className="font-display font-extrabold text-2xl tabular-nums" style={{ color }}>{value}</div>
    </div>
  );
}

export const Complete = memo(CompleteImpl);
