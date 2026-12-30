import { useEffect, useId, useRef } from "react";
import { t, tf } from "../domain/i18n";
import { FEEDBACK_EMAIL } from "../lib/config";
import { Button } from "./ui";
import { useTabTrap } from "../lib/keys";

// Injected by Vite `define` (see vite.config.ts). Declared locally — the build
// stamp is only referenced here (mirrors Profile.tsx's local declaration).
declare const __BUILD_DATE__: string;
declare const __BUILD_HASH__: string;

// The hosted feedback form (a human creates a free Tally / Google Form later and
// sets this env var — see `.env.example`). ONE overridable source; when unset the
// "Open the feedback form" button hides gracefully and only the mailto remains.
const FORM_URL = (import.meta.env.VITE_FEEDBACK_FORM_URL || "") as string;

// Build a coarse prefill string: the app build stamp + how many units the learner
// has finished. Deliberately NOT a progress dump and carries no ids — just enough
// context to triage a report. Shared by the mailto body and the form query.
function context(unitsCompleted: number): string {
  const build = `${__BUILD_DATE__}·${__BUILD_HASH__}`;
  return `Dilim ${build} · units done: ${unitsCompleted}`;
}

function mailtoHref(unitsCompleted: number): string {
  const subject = encodeURIComponent("Dilim feedback");
  const body = encodeURIComponent(`\n\n— — —\n${context(unitsCompleted)}`);
  return `mailto:${FEEDBACK_EMAIL}?subject=${subject}&body=${body}`;
}

// Append the coarse context to the hosted form as a query param so it prefills a
// hidden field (Tally/Google Forms both read query params). Nothing personal.
function formHref(unitsCompleted: number): string {
  if (!FORM_URL) return "";
  const sep = FORM_URL.includes("?") ? "&" : "?";
  return `${FORM_URL}${sep}ctx=${encodeURIComponent(context(unitsCompleted))}`;
}

// FeedbackSheet — no-account "report a problem / suggest" bottom sheet, reachable
// from Profile and the Complete screen. Same accessible dialog idiom as AboutSheet /
// OutOfHeartsSheet: role="dialog" + aria-modal, focus captured on mount and restored
// on close, Escape + backdrop dismiss, semantic tokens (light/dark), safe-area
// bottom padding, reduce-motion handled by the shared .anim-slideup (gated in
// index.css). Links out only (mailto + optional hosted form) — no in-app form, no
// backend, no PII.
export function FeedbackSheet({ unitsCompleted, onClose }: { unitsCompleted: number; onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const formUrl = formHref(unitsCompleted);

  useTabTrap(sheetRef);

  // Focus the sheet on mount; restore focus to the opener on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  // Escape closes (keyboard parity with the backdrop tap).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ background: "rgba(0,0,0,.5)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={sheetRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] rounded-t-3xl p-5 anim-slideup outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)" }}
      >
        <h2 id={titleId} className="font-display text-xl mb-2">{t("fb_title")}</h2>
        <p className="text-sm mb-3" style={{ color: "var(--ink)" }}>{t("fb_body")}</p>
        <p className="text-[12px] mb-4" style={{ color: "var(--muted)" }}>{t("fb_privacy")}</p>

        <div className="flex flex-col gap-2.5">
          {formUrl && (
            <a href={formUrl} target="_blank" rel="noopener noreferrer" className="block">
              <Button block>{t("fb_form")}</Button>
            </a>
          )}
          {FEEDBACK_EMAIL && (
            <a href={mailtoHref(unitsCompleted)} className="block">
              <Button variant="ghost" block>{t("fb_email")}</Button>
            </a>
          )}
          <Button variant="ghost" onClick={onClose} block>{t("fb_close")}</Button>
        </div>

        {/* Show the build stamp so a bug report can quote the exact version. */}
        <p className="text-[11px] mt-3 text-center tabular-nums" style={{ color: "var(--muted)" }}>
          {tf("pr_build", { v: `${__BUILD_DATE__}·${__BUILD_HASH__}` })}
        </p>
      </div>
    </div>
  );
}
