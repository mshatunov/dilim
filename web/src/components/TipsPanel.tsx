import { useEffect, useRef } from "react";
import type { Unit } from "../domain/types";
import { speak } from "../domain/audio";
import { t, pick } from "../domain/i18n";

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

export function TipsPanel({ unit, onClose }: { unit: Unit | undefined; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);

  // Real modal focus management: move focus into the dialog on open, trap Tab so
  // it can't leak to the lesson controls underneath (aria-modal claims they're
  // inert), close on its OWN Escape (independent of LessonPlayer's keydown, which
  // lives on a separate container), and restore focus to the trigger on close.
  useEffect(() => {
    if (!unit) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    // Focus the first focusable (the close ✕); fall back to the panel itself.
    const focusables = panel ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
    (focusables[0] ?? panel)?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      previouslyFocused?.focus?.();
    };
  }, [unit, onClose]);

  if (!unit) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ background: "rgba(0,0,0,.4)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${t("tp_tipsFor")} ${unit.title}`}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="w-full max-w-[480px] rounded-t-3xl p-5 anim-slideup outline-none max-h-[85dvh] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky -top-5 z-[1] flex items-center justify-between mb-2 -mt-2 py-2" style={{ background: "var(--surface)" }}>
          <h2 className="font-display text-xl">{unit.icon} {unit.title} — {t("tp_tipsSuffix")}</h2>
          <button onClick={onClose} aria-label={t("tp_close")} className="w-11 h-11 -mr-3 shrink-0 grid place-items-center text-2xl" style={{ color: "var(--muted)" }}>✕</button>
        </div>
        <p className="text-sm mb-4" style={{ color: "var(--ink)" }}>💡 {pick(unit.grammar, unit.grammarRu)}</p>
        <h3 className="font-display text-sm mb-2" style={{ color: "var(--muted)" }}>{t("tp_keyWords")}</h3>
        <div className="flex flex-wrap gap-2">
          {unit.vocab.slice(0, 14).map((v) => (
            <button
              key={v.az}
              onClick={() => speak(v.az)}
              className="rounded-xl border-2 px-3 py-1.5 text-sm font-extrabold"
              style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--ink)" }}
            >
              {v.emoji ?? ""} {v.az} · <span style={{ color: "var(--muted)" }}>{pick(v.en, v.ru)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
