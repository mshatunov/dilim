// LangToggle — pick the communication language (the language Azerbaijani is
// taught THROUGH). Committing fromLang re-renders AppProvider, which rebuilds the
// course in the new language and re-syncs the i18n bridge.
//
// On switch it (1) fires an aria-live toast so a screen-reader user hears the
// change, and (2) shows a live gloss preview (alma → apple / alma → яблоко) that
// re-renders in the now-selected language, making the effect concrete before the
// user commits to it.
import { useEffect, useRef, useState } from "react";
import { useApp } from "../store/AppStore";
import { LANG_OPTIONS, pick, t } from "../domain/i18n";
import type { FromLang } from "../domain/i18n";
import { OptionButton } from "./ui";

// Demo word for the gloss preview — `alma` (🍎) is canonical content vocab.
const PREVIEW = { az: "alma", emoji: "🍎" } as const;

export function LangToggle() {
  const { state, commit } = useApp();
  const [toast, setToast] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function choose(id: FromLang) {
    if (id === state.fromLang) return;
    commit((d) => { d.fromLang = id; });
    // Toast text is itself in the language just switched TO.
    setToast(t(id === "ru" ? "lang_switchedRu" : "lang_switchedEn", id));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(""), 2600);
  }

  // Preview resolves in the currently-selected language (re-renders post-commit).
  const gloss = pick("apple", "яблоко");

  return (
    <div>
      <div
        role="group"
        aria-label={t("ob_lang")}
        className="grid grid-cols-2 gap-2 mt-2"
      >
        {LANG_OPTIONS.map((o) => {
          const active = state.fromLang === o.id;
          return (
            <OptionButton
              key={o.id}
              active={active}
              aria-pressed={active}
              onClick={() => choose(o.id)}
            >
              <span aria-hidden>{o.flag}</span> {o.label}
            </OptionButton>
          );
        })}
      </div>

      {/* Live gloss preview — concrete demonstration of what changes. */}
      <div
        className="mt-2 flex items-center justify-center gap-2 text-sm font-extrabold"
        style={{ color: "var(--muted)" }}
      >
        <span aria-hidden>{PREVIEW.emoji}</span>
        <span style={{ color: "var(--ink)" }}>{PREVIEW.az}</span>
        <span aria-hidden>→</span>
        <span style={{ color: "var(--sky-text)" }}>{gloss}</span>
      </div>

      {/* Polite live region — present at all times so the switch is announced. */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {toast}
      </div>
    </div>
  );
}
