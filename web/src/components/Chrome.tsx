import { memo, useEffect, useRef, useState } from "react";
import { useApp } from "../store/AppStore";
import { t, tf, LANG_OPTIONS } from "../domain/i18n";
import { CONFIG, lexemeStats } from "../domain/progress";
import { useCountUp } from "../lib/useCountUp";

export type Tab = "home" | "map" | "practice" | "words" | "profile";

// Fire a transient reaction class when `value` moves in the watched direction,
// then auto-clear it so the CSS animation can re-run on the next change. The
// class itself is reduced-motion-gated in index.css (WF2), so this only chooses
// WHICH animation plays — never whether motion is forced. Skips the first mount
// (no reaction on initial render / hydration).
function useBump(value: number, dir: "up" | "down" | "both", cls: string, ms = 600): string {
  const prev = useRef(value);
  const [active, setActive] = useState("");
  useEffect(() => {
    const delta = value - prev.current;
    prev.current = value;
    const hit = dir === "both" ? delta !== 0 : dir === "up" ? delta > 0 : delta < 0;
    if (!hit) return;
    setActive(cls);
    const id = setTimeout(() => setActive(""), ms);
    return () => clearTimeout(id);
  }, [value, dir, cls, ms]);
  return active;
}

function HudInner({ onNav }: { onNav: (t: Tab) => void }) {
  const { state } = useApp();
  const pct = Math.min(100, Math.round((state.xp.today / state.dailyGoalXp) * 100));
  const lang = LANG_OPTIONS.find((o) => o.id === state.fromLang);

  // Count-up display values (aria stays on the true state value below). The hook
  // snaps on first mount + under reduced motion, so SR users and no-motion users
  // see the final number immediately.
  const gemsShown = useCountUp(state.gems);
  const xpShown = useCountUp(state.xp.today);

  // Reaction cues, all reduced-motion-gated via their CSS classes:
  const streakBump = useBump(state.streak.current, "up", "hud-flame");
  const gemsBump = useBump(state.gems, "up", "hud-pop");
  const heartHit = useBump(state.hearts.current, "down", "hud-heart-hit");
  const heartRefill = useBump(state.hearts.current, "up", "hud-pop");
  const xpBump = useBump(state.xp.today, "up", "hud-pop");

  const [help, setHelp] = useState(false);

  return (
    <header
      className="sticky top-0 z-10 flex items-center gap-3 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b-2"
      style={{ background: "var(--surface)", borderColor: "var(--line)" }}
    >
      <button type="button" onClick={() => setHelp((v) => !v)} aria-expanded={help} title={t("hud_help")} className="flex items-center gap-3 min-w-0 min-h-[44px]">
        <div
          className={`font-extrabold text-[15px] tabular-nums ${streakBump}`}
          style={{ color: "var(--gold-text)" }}
          aria-label={tf("hud_streakAria", { n: state.streak.current })}
          title={t("hud_dayStreak")}
        >
          <span className="hud-flame-icon" aria-hidden>🔥</span> {state.streak.current}
        </div>
        <div
          className={`font-extrabold text-[15px] tabular-nums ${gemsBump}`}
          style={{ color: "var(--sky-text)" }}
          aria-label={tf("hud_gemsAria", { n: state.gems })}
          title={t("hud_gems")}
        >
          <span aria-hidden>💎</span> <span aria-hidden>{gemsShown}</span>
        </div>
        <div
          className={`font-extrabold text-[15px] tabular-nums ${heartHit || heartRefill}`}
          style={{ color: "var(--danger)" }}
          aria-label={tf("hud_heartsAria", { n: state.hearts.current })}
          title={t("hud_hearts")}
        >
          <span aria-hidden>❤️</span> {state.hearts.current}
        </div>
      </button>
      {help && (
        <div role="status" className="absolute left-3 right-3 top-full mt-1 rounded-2xl border-2 p-3 text-[13px] text-left anim-pop" style={{ background: "var(--card)", borderColor: "var(--line)", borderBottomWidth: 4 }}>
          <p className="m-0">{tf("hud_helpHearts", { m: Math.round(CONFIG.heartRegenMs / 60_000) })}</p>
          <p className="mt-1.5 mb-0">{t("hud_helpGems")}</p>
          <p className="mt-1.5 mb-0">{t("hud_helpStreak")}</p>
          <button type="button" onClick={() => setHelp(false)} className="mt-2 font-extrabold" style={{ color: "var(--sky-text)" }}>{t("coach_gotIt")}</button>
        </div>
      )}
      <button
        onClick={() => onNav("profile")}
        className="ml-auto shrink-0 grid place-items-center w-11 h-11 rounded-xl text-lg leading-none border-2"
        style={{ background: "var(--card)", borderColor: "var(--line)" }}
        aria-label={t("pr_language")}
        title={lang?.label}
      >
        <span aria-hidden>{lang?.flag}</span>
      </button>
      <div
        role="img"
        className={`text-right min-w-[96px] shrink-0 ${xpBump}`}
        aria-label={tf("hud_xpAria", { a: state.xp.today, b: state.dailyGoalXp })}
      >
        <div className="h-2.5 rounded-full overflow-hidden" style={{ background: "var(--line)" }}>
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: "var(--gold)" }} />
        </div>
        <small className="text-[11px] tabular-nums" aria-hidden>{xpShown}/{state.dailyGoalXp} XP</small>
      </div>
    </header>
  );
}

export const Hud = memo(HudInner);

export function BottomNav({ active, onNav }: { active: Tab; onNav: (t: Tab) => void }) {
  const { state } = useApp();
  const due = lexemeStats(state).due;
  const tabs: { id: Tab; icon: string; label: string; badge?: number }[] = [
    { id: "home", icon: "🏠", label: t("nav_learn") },
    { id: "map", icon: "🗺️", label: t("nav_map") },
    { id: "practice", icon: "🔁", label: t("nav_practice"), badge: due },
    { id: "words", icon: "📖", label: t("nav_words") },
    { id: "profile", icon: "🧑", label: t("nav_profile") },
  ];
  const navRef = useRef<HTMLElement>(null);

  // ARIA tablist keyboard pattern. Roving tabindex keeps a single tab stop, so the
  // inactive tabs are unreachable by Tab alone — Arrow/Home/End move focus
  // (and selection) across them. Without this they'd be keyboard-dead.
  const onKeyDown = (e: React.KeyboardEvent) => {
    // On wide screens the bar is a column (index.css, WF10): Up/Down move there.
    const column = window.matchMedia?.("(min-width: 1000px)")?.matches;
    const forward = e.key === "ArrowRight" || (column && e.key === "ArrowDown");
    const back = e.key === "ArrowLeft" || (column && e.key === "ArrowUp");
    if (!forward && !back && !["Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = tabs.findIndex((tab) => tab.id === active);
    let next = i;
    if (forward) next = (i + 1) % tabs.length;
    else if (back) next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    onNav(tabs[next].id);
    const btns = navRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    btns?.[next]?.focus();
  };

  return (
    <nav
      ref={navRef}
      role="tablist"
      aria-label={t("nav_main")}
      onKeyDown={onKeyDown}
      className="app-nav fixed left-0 right-0 bottom-0 max-w-[480px] mx-auto flex justify-around pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] border-t-2 z-10"
      style={{ background: "var(--surface)", borderColor: "var(--line)" }}
    >
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-label={tab.badge ? `${tab.label} (${tab.badge})` : tab.label}
          aria-selected={active === tab.id}
          tabIndex={active === tab.id ? 0 : -1}
          onClick={() => onNav(tab.id)}
          className="relative grid place-items-center gap-0.5 px-3 max-[374px]:px-1 py-1 rounded-xl font-extrabold uppercase text-[11px] max-[374px]:text-[10px] min-w-0"
          style={{ color: active === tab.id ? "var(--sky-text)" : "var(--muted)", background: active === tab.id ? "var(--sky-soft)" : "transparent" }}
        >
          <span className="text-2xl" aria-hidden>{tab.icon}</span>
          <span className="truncate max-w-full">{tab.label}</span>
          {tab.badge ? (
            <span
              aria-hidden
              className="absolute top-0 right-1 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full text-[10px] font-extrabold tabular-nums text-white"
              style={{ background: "var(--danger)" }}
            >
              {tab.badge > 99 ? "99+" : tab.badge}
            </span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}
