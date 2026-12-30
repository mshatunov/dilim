import { useEffect, useId, useRef } from "react";
import { t } from "../domain/i18n";
import { isNative } from "../lib/native";
import { CLOUD, FEEDBACK_EMAIL, PAGES, TELEMETRY_CONFIGURED } from "../lib/config";
import { Button } from "./ui";
import { useTabTrap } from "../lib/keys";

// Placeholder feedback address — WF03 replaces this with the real consent-designed
// feedback channel. Kept as a single overridable constant so there's one edit site.
const FEEDBACK_MAILTO = `mailto:${FEEDBACK_EMAIL}?subject=Dilim%20feedback`;

// AboutSheet — a lightweight, accessible "about / privacy" bottom sheet reachable
// from Profile. Mirrors the OutOfHeartsSheet dialog idiom exactly: role="dialog" +
// aria-modal, focus captured on mount and restored on close, Escape + backdrop
// dismiss, semantic tokens (light/dark), safe-area bottom padding, reduce-motion
// handled by the shared .anim-slideup (already gated in index.css).
export function AboutSheet({ onClose }: { onClose: () => void }) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const noStats = (isNative() || PAGES) && !TELEMETRY_CONFIGURED;
  const privacyKey = CLOUD
    ? noStats ? "about_privacyCloudNoStats" : "about_privacyCloud"
    : noStats ? "about_privacyNative" : "about_privacy";

  useTabTrap(sheetRef);

  // Focus the sheet on mount; restore focus to the opener on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  // Escape closes the sheet (keyboard parity with the backdrop tap).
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
        <h2 id={titleId} className="font-display text-xl mb-2">{t("about_title")}</h2>
        <p className="text-sm mb-2" style={{ color: "var(--ink)" }}>{t("about_what")}</p>
        <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>{t(CLOUD ? "about_offlineCloud" : "about_offline")}</p>

        <h3 className="font-display text-base mb-1">{t("about_privacyTitle")}</h3>
        <p className="text-sm mb-4" style={{ color: "var(--muted)" }}>{t(privacyKey)}</p>

        <div className="flex flex-col gap-2.5">
          {FEEDBACK_EMAIL && (
            <a href={FEEDBACK_MAILTO} className="block">
              <Button variant="ghost" block>{t("about_feedback")}</Button>
            </a>
          )}
          <Button block onClick={onClose}>{t("about_close")}</Button>
        </div>
      </div>
    </div>
  );
}
