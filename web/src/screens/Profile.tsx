import { memo, useState } from "react";
import { useApp } from "../store/AppStore";
import * as P from "../domain/progress";
import { CONFIG } from "../domain/progress";
import { BADGES } from "../domain/achievements";
import { describeVoice, audioPackInfo, audioPackSupported, downloadAudioPack } from "../domain/audio";
import { track, isTelemetryEnabled, setTelemetryEnabled } from "../lib/analytics";
import { disableNativeReminder, enableNativeReminder, isNative, nativeReminderOn, nativeShare } from "../lib/native";
import { CLOUD, FEEDBACK_AVAILABLE, PAGES, TELEMETRY_CONFIGURED } from "../lib/config";
import { AccountCard } from "../components/AccountCard";
import { FamilyCard } from "../components/FamilyCard";
import { t, tf, pick } from "../domain/i18n";
import { Mascot } from "../components/Mascot";
import { Button, Card } from "../components/ui";
import { ThemeToggle } from "../components/ThemeToggle";
import { LangToggle } from "../components/LangToggle";
import { AboutSheet } from "../components/AboutSheet";
import { FeedbackSheet } from "../components/FeedbackSheet";
import { RepairSheet } from "../components/RepairSheet";

// Injected by Vite `define` (see vite.config.ts). Declared locally because the
// build stamp is consumed only here.
declare const __BUILD_DATE__: string;
declare const __BUILD_HASH__: string;

const HEATMAP_WEEKS = 12;
const HEATMAP_DAYS = HEATMAP_WEEKS * 7;

function ProfileImpl() {
  const { state, course, commit, resetAll, cloud } = useApp();
  // What a reset erases depends on the session (see resetState).
  const eraseConfirm = !CLOUD || !state.cloud ? "pr_eraseConfirm" : cloud?.signedIn ? "pr_eraseConfirmSynced" : "pr_eraseConfirmSignedOut";
  const stats = P.lexemeStats(state);
  const progress = P.courseProgress(state, course.units);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [repairOpen, setRepairOpen] = useState(false);
  // Fallback entry to the one-time streak-repair offer while its 48h window is open
  // (the primary surface is the Home interstitial; this catches a learner who
  // dismissed it there and wants it back).
  const canRepair = P.canRepairStreak(state);
  const repairCost = canRepair ? P.repairOfferCost(state) : 0;
  // Telemetry opt-out lives in the analytics meta key (not ProgressState), so it's
  // tracked in local state seeded from there rather than via commit().
  const [reminder, setReminder] = useState(() => nativeReminderOn());
  const [shareStats, setShareStats] = useState(() => isTelemetryEnabled());
  // Coarse "units finished" for the feedback context (no ids, no progress dump).
  const unitsCompleted = course.units.filter((u) => u.lessons.every((l) => P.isLessonDone(state, l.id))).length;

  return (
    <main className="pb-24 pt-3 px-4">
      <div className="flex flex-col items-center text-center">
        <Mascot size={96} />
        <h1 tabIndex={-1} className="font-display text-2xl mt-1 outline-none">{t("pr_title")}</h1>
      </div>

      <Card className="mt-4">
        <h3 className="font-display">{t("pr_language")}</h3>
        <LangToggle />
        <p className="text-[12px] mt-2 m-0" style={{ color: "var(--muted)" }}>{t("pr_langReassure")}</p>
      </Card>

      {CLOUD && <AccountCard />}
      {CLOUD && <FamilyCard />}

      <div className="wide-3 grid grid-cols-2 gap-2.5 my-4">
        <Tile label={t("pr_totalXp")} value={state.xp.total} />
        <StreakTile current={state.streak.current} freezes={state.streak.freezesAvailable} />
        <Tile label={t("pr_longestStreak")} value={state.streak.longest} />
        <Tile label={t("pr_gems")} value={`💎 ${state.gems}`} />
        <Tile label={t("pr_wordsLearned")} value={stats.learned} />
        <Tile label={t("pr_lessonsDone")} value={`${progress.done}/${progress.total}`} />
      </div>

      <HeatmapCard xpByDay={state.xpByDay} tz={state.tz} dailyGoalXp={state.dailyGoalXp} />

      <Card className="mb-3">
        <h3 className="font-display">{t("pr_appearance")}</h3>
        <ThemeToggle />
        <div className="flex flex-col gap-2 mt-3">
          <label className="flex items-center justify-between font-extrabold text-sm">
            <span>{t("pr_sound")}</span>
            <input
              type="checkbox"
              className="w-5 h-5"
              checked={state.settings.soundEnabled}
              onChange={(e) => commit((d) => P.updateSetting(d, "soundEnabled", e.target.checked))}
            />
          </label>
          <label className="flex items-center justify-between font-extrabold text-sm">
            <span>{t("pr_reduceMotion")}</span>
            <input
              type="checkbox"
              className="w-5 h-5"
              checked={state.settings.reduceMotion}
              onChange={(e) => commit((d) => P.updateSetting(d, "reduceMotion", e.target.checked))}
            />
          </label>
          {isNative() && (
            <label className="flex items-center justify-between font-extrabold text-sm">
              <span>{t("set_reminder")}</span>
              <input
                type="checkbox"
                className="w-5 h-5"
                checked={reminder}
                onChange={async (e) => {
                  if (!e.target.checked) {
                    disableNativeReminder();
                    setReminder(false);
                    return;
                  }
                  const ok = await enableNativeReminder();
                  setReminder(ok);
                  if (!ok) alert(t("set_reminderDenied"));
                }}
              />
            </label>
          )}
          {/* Anonymous-usage-stats opt-out (default ON). Persisted in the analytics
              meta key; honoured before every send. Honest hint copy. */}
          {(TELEMETRY_CONFIGURED || !(isNative() || PAGES)) && <><label className="flex items-center justify-between font-extrabold text-sm">
            <span>{t("set_telemetry")}</span>
            <input
              type="checkbox"
              className="w-5 h-5"
              checked={shareStats}
              onChange={(e) => {
                setShareStats(e.target.checked);
                setTelemetryEnabled(e.target.checked);
              }}
            />
          </label>
          <p className="text-[11px] m-0" style={{ color: "var(--muted)" }}>{t("set_telemetryHint")}</p></>}
        </div>
      </Card>

      <Card className="mb-3">
        <h3 className="font-display">{t("pr_badges")}</h3>
        <div className="wide-3 grid grid-cols-2 gap-2 mt-2">
          {BADGES.map((b) => {
            const earned = !!state.achievements[b.id];
            return (
              <div
                key={b.id}
                className="rounded-xl border-2 p-2.5 flex items-start gap-2"
                style={{ borderColor: earned ? "var(--gold)" : "var(--line)", background: "var(--card)" }}
              >
                <span className="text-2xl shrink-0" aria-hidden style={{ filter: earned ? "none" : "grayscale(1)", opacity: earned ? 1 : 0.5 }}>{b.emoji}</span>
                <div className="min-w-0">
                  <div className="font-extrabold text-[13px] leading-tight line-clamp-2" style={{ color: earned ? "var(--ink)" : "var(--muted)" }}>{pick(b.label, b.labelRu)}</div>
                  <div className="text-[10px] leading-tight line-clamp-2" style={{ color: "var(--muted)" }}>{earned ? t("pr_unlocked") : pick(b.desc, b.descRu)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      {canRepair && (
        <Card className="mb-3">
          <h3 className="font-display">{t("repair_cardTitle")}</h3>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            {tf("repair_title", { n: state.streak.lastStreak ?? 0 })}
          </p>
          <Button variant="gold" className="mt-1" onClick={() => setRepairOpen(true)}>
            {tf("repair_cta", { gems: repairCost })}
          </Button>
        </Card>
      )}

      <Card className="mb-3">
        <h3 className="font-display">{t("pr_freezeTitle")}</h3>
        <p className="text-sm" style={{ color: "var(--muted)" }}>
          {tf("pr_freeze", { n: state.streak.freezesAvailable })}
        </p>
        <div role="img" className="flex items-center gap-1.5 my-1 text-lg" aria-label={tf("pr_freeze", { n: state.streak.freezesAvailable })}>
          {Array.from({ length: CONFIG.maxFreezes }).map((_, i) => (
            <span key={i} aria-hidden style={{ filter: i < state.streak.freezesAvailable ? "none" : "grayscale(1)", opacity: i < state.streak.freezesAvailable ? 1 : 0.4 }}>❄️</span>
          ))}
        </div>
        <Button
          variant="ghost"
          onClick={() => {
            const ok = commit((d) => P.buyFreeze(d));
            if (ok) track({ name: "freeze_bought" });
            else alert(t("pr_cantBuy"));
          }}
        >
          {t("pr_buyFreeze")} (💎 {CONFIG.freezeCostGems})
        </Button>
      </Card>

      <Card className="mb-3">
        <h3 className="font-display">{t("pr_dailyGoal")}</h3>
        <div className="flex flex-col gap-2 mt-1">
          {CONFIG.dailyGoalOptions.map((o) => {
            const active = o.xp === state.dailyGoalXp;
            return (
              <button
                key={o.id}
                onClick={() => commit((d) => P.setDailyGoal(d, o.xp))}
                className="flex justify-between items-center rounded-xl border-2 px-4 py-2.5 font-extrabold"
                style={{
                  borderColor: active ? "var(--green)" : "var(--line)",
                  borderBottomWidth: 4,
                  background: active ? "var(--green-soft)" : "var(--card)",
                  color: active ? "var(--green-text)" : "var(--ink)",
                }}
              >
                <span>{t(`goal_${o.id}`)}</span>
                <b className="tabular-nums">{o.xp} XP</b>
              </button>
            );
          })}
        </div>
      </Card>

      <AudioPackCard />

      <Card>
        <p className="text-sm m-0" style={{ color: "var(--muted)" }}>{t("pr_audio")} {describeVoice()}</p>
        <Button
          variant="ghost"
          className="mt-2"
          style={{ color: "var(--danger)", borderColor: "#f3c9c9" }}
          onClick={() => {
            if (confirm(t(eraseConfirm))) resetAll();
          }}
        >
          {t("pr_reset")}
        </Button>
      </Card>

      <div className="flex flex-col items-center gap-2 mt-4">
        {FEEDBACK_AVAILABLE && <Button variant="ghost" onClick={() => { track({ name: "feedback_open" }); setFeedbackOpen(true); }}>{t("fb_open")}</Button>}
        <Button variant="ghost" onClick={() => setAboutOpen(true)}>{t("pr_about")}</Button>
        <p className="text-[11px] m-0 tabular-nums" style={{ color: "var(--muted)" }}>
          {tf("pr_build", { v: `${__BUILD_DATE__}·${__BUILD_HASH__}` })}
        </p>
      </div>

      {aboutOpen && <AboutSheet onClose={() => setAboutOpen(false)} />}
      {feedbackOpen && <FeedbackSheet unitsCompleted={unitsCompleted} onClose={() => setFeedbackOpen(false)} />}
      {repairOpen && <RepairSheet onClose={() => setRepairOpen(false)} />}
    </main>
  );
}

function Tile({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-2xl border-2 p-3 text-center" style={{ background: "var(--card)", borderColor: "var(--line)", borderBottomWidth: 4 }}>
      <div className="font-display font-extrabold text-2xl leading-tight tabular-nums">{value}</div>
      <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{label}</div>
    </div>
  );
}

// Streak tile carries a Share affordance on a genuine streak (≥1 day): renders a
// branded card to an offscreen canvas and offers it via navigator.share, falling
// back to download + clipboard text where the Web Share API is unavailable.
function StreakTile({ current, freezes }: { current: number; freezes: number }) {
  const canShare = current >= 1;
  return (
    <div className="relative rounded-2xl border-2 p-3 text-center" style={{ background: "var(--card)", borderColor: "var(--line)", borderBottomWidth: 4 }}>
      <div className="font-display font-extrabold text-2xl leading-tight tabular-nums">
        🔥 {current}{freezes > 0 ? <span aria-hidden> ❄️</span> : null}
      </div>
      <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{t("pr_dayStreak")}</div>
      {canShare && (
        <button
          onClick={() => shareStreak(current)}
          className="mt-1 rounded-full px-4 min-h-[44px] text-[11px] font-extrabold"
          style={{ background: "var(--green-soft)", color: "var(--green-text)" }}
          aria-label={t("share_cta")}
        >
          {t("share_cta")}
        </button>
      )}
    </div>
  );
}

async function shareStreak(days: number): Promise<void> {
  const text = tf("share_streak", { n: days });
  track({ name: "share_card", kind: "streak" });
  try {
    const blob = await renderStreakCard(days);
    if (blob && (await nativeShare(blob, text))) return;
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (blob && typeof nav.share === "function") {
      const file = new File([blob], "dilim-streak.png", { type: "image/png" });
      const data: ShareData = { text, files: [file] } as ShareData;
      if (!nav.canShare || nav.canShare(data)) {
        await nav.share(data);
        return;
      }
    }
    if (blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dilim-streak.png";
      a.click();
      URL.revokeObjectURL(url);
    }
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      /* clipboard optional */
    }
  } catch {
    /* sharing is best-effort; never throw into the UI */
  }
}

// Draw a small branded streak card (no network, deterministic) for sharing.
function renderStreakCard(days: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 600;
      canvas.height = 315;
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.fillStyle = "#c0143c";
      ctx.fillRect(0, 0, 600, 315);
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.font = "800 96px system-ui, sans-serif";
      ctx.fillText(`🔥 ${days}`, 300, 150);
      ctx.font = "700 30px system-ui, sans-serif";
      ctx.fillText(tf("share_streak", { n: days }), 300, 220);
      ctx.font = "600 22px system-ui, sans-serif";
      ctx.fillText("Dilim 🍎", 300, 270);
      canvas.toBlob((b) => resolve(b), "image/png");
    } catch {
      resolve(null);
    }
  });
}

// ~12-week XP heatmap. Cells are tinted by that day's XP relative to the daily
// goal (0 → empty, partial → light, ≥goal → full). Pure date math (no RNG).
function HeatmapCard({ xpByDay, tz, dailyGoalXp }: { xpByDay: Record<string, number>; tz: string; dailyGoalXp: number }) {
  const today = P.systemClock.today(tz);
  // Build the day grid ending today, padded so the last column ends on `today`.
  const days: { date: string; xp: number }[] = [];
  for (let i = HEATMAP_DAYS - 1; i >= 0; i--) {
    const date = P.addDays(today, -i);
    days.push({ date, xp: xpByDay[date] || 0 });
  }

  const daysStudied = days.filter((d) => d.xp > 0).length;
  // Best week = max XP summed over any of the 12 contiguous 7-day columns.
  let bestWeek = 0;
  for (let w = 0; w < HEATMAP_WEEKS; w++) {
    let sum = 0;
    for (let d = 0; d < 7; d++) sum += days[w * 7 + d]?.xp || 0;
    if (sum > bestWeek) bestWeek = sum;
  }

  const goal = Math.max(1, dailyGoalXp);
  const tint = (xp: number): string => {
    if (xp <= 0) return "var(--line)";
    if (xp >= goal) return "var(--green)";
    if (xp >= goal / 2) return "color-mix(in srgb, var(--green) 70%, var(--line))";
    return "color-mix(in srgb, var(--green) 40%, var(--line))";
  };

  return (
    <Card className="mb-3">
      <h3 className="font-display">{t("pr_heatmap")}</h3>
      <div className="flex gap-1 mt-2 overflow-x-auto" role="img" aria-label={t("pr_heatmap")}>
        {Array.from({ length: HEATMAP_WEEKS }).map((_, w) => (
          <div key={w} className="flex flex-col gap-1">
            {Array.from({ length: 7 }).map((_, d) => {
              const cell = days[w * 7 + d];
              return (
                <div
                  key={d}
                  className="w-3 h-3 rounded-[3px]"
                  style={{ background: tint(cell?.xp || 0) }}
                  title={cell ? `${cell.date}: ${cell.xp} XP` : undefined}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 mt-3">
        <div className="text-center">
          <div className="font-display font-extrabold text-xl tabular-nums">{daysStudied}</div>
          <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{t("pr_daysStudied")}</div>
        </div>
        <div className="text-center">
          <div className="font-display font-extrabold text-xl tabular-nums">{bestWeek} XP</div>
          <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{t("pr_bestWeek")}</div>
        </div>
      </div>
    </Card>
  );
}

// Offline audio pack (WF05): warm the SW cache with every native az-AZ clip so
// covered lessons work offline. Hidden entirely where Cache Storage is missing
// (the app still streams audio on demand). Progress + terminal states are live
// regions so screen readers follow the download; the button is a real <button>.
type PackState =
  | { phase: "idle" }
  | { phase: "downloading"; done: number; total: number }
  | { phase: "done" }
  | { phase: "partial"; ok: number; total: number };

function AudioPackCard() {
  const [st, setSt] = useState<PackState>({ phase: "idle" });
  if (!audioPackSupported()) return null;
  const { count, approxBytes } = audioPackInfo();
  const mb = Math.max(1, Math.round(approxBytes / (1024 * 1024)));

  const start = async () => {
    if (st.phase === "downloading") return;
    setSt({ phase: "downloading", done: 0, total: count });
    // (No telemetry event here: the analytics event union lives in WF03's
    // src/lib/analytics.ts; adding an `audio_pack_download` variant is a WF03
    // follow-up. The feature works fully without it.)
    const res = await downloadAudioPack((done, total) =>
      setSt({ phase: "downloading", done, total }),
    );
    setSt(res.failed === 0 ? { phase: "done" } : { phase: "partial", ok: res.ok, total: res.total });
  };

  return (
    <Card className="mb-3">
      <h3 className="font-display">{t("ap_title")}</h3>
      <p className="text-sm mt-1 mb-2" style={{ color: "var(--muted)" }}>{t("ap_body")}</p>
      {st.phase !== "done" && (
        <Button variant="ghost" onClick={start} disabled={st.phase === "downloading"}>
          {st.phase === "downloading"
            ? tf("ap_downloading", { done: st.done, total: st.total })
            : tf("ap_download", { mb })}
        </Button>
      )}
      <div role="status" aria-live="polite" className="text-sm font-extrabold mt-2 m-0">
        {st.phase === "done" && <span style={{ color: "var(--green-text)" }}>{t("ap_done")}</span>}
        {st.phase === "partial" && (
          <span style={{ color: "var(--gold-text)" }}>{tf("ap_partial", { ok: st.ok, total: st.total })}</span>
        )}
      </div>
    </Card>
  );
}

export const Profile = memo(ProfileImpl);
