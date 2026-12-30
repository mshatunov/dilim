import { useState } from "react";
import { t } from "../domain/i18n";

// IosInstallHint — a compact, dismissible "Add to Home Screen" guide shown ONCE on
// the Complete screen after the first lesson, ONLY on iOS Safari that isn't already
// installed. It fills the gap left by RetentionCard's install button, which relies on
// Chromium's `beforeinstallprompt` — an event iOS Safari never fires. There is no
// programmatic install on iOS; the only path is the manual Share → "Add to Home
// Screen" flow, so we show the 3 steps as an SVG illustration (no screenshots).
//
// Guarantees (WF08 / GLOBAL-CONTRACT):
//   • Feature-detected: renders nothing unless the platform is iOS Safari AND the app
//     is not already running standalone. Zero effect on Android / desktop / installed.
//   • Dismiss persists forever via its OWN localStorage key `dilim.iosHint.v1` (kept
//     separate from the WF03 analytics `dilim.meta.v1`, which this stage doesn't own).
//   • i18n EN + RU, a11y (dialog-free inline card, real button, aria on the glyphs),
//     reduced-motion (uses the shared `.anim-fadein-up`, already gated in index.css).
//   • Detection is INJECTABLE (see `shouldShowIosHint`) so the unit test drives every
//     branch with mocked user-agents and standalone flags — no real browser needed.

const HINT_KEY = "dilim.iosHint.v1";

// Minimal navigator surface the detector needs — injectable for tests.
export interface IosEnv {
  userAgent: string;
  maxTouchPoints: number;
  /** navigator.standalone (iOS Safari only) — true when launched from Home Screen. */
  standalone?: boolean;
  /** matchMedia('(display-mode: standalone)').matches — installed PWA on any platform. */
  displayModeStandalone: boolean;
}

// True iff this is iOS Safari (the browser that CAN add to Home Screen) running in a
// normal browser tab (not already installed). Excludes iOS Chrome/Firefox/other in-app
// WebViews (CriOS / FxiOS / etc.) because their Add-to-Home flow differs / is absent, so
// showing Safari's Share-sheet steps there would misguide the user.
//
// Kept file-local (not exported) so this component file exports ONLY the component +
// the injectable `IosEnv` type (keeps oxlint's only-export-components clean, matching
// the codebase baseline). The full detection matrix is covered via the component's
// render tests, which drive it through the `env` prop (see IosInstallHint.test.tsx).
function shouldShowIosHint(env: IosEnv): boolean {
  const ua = env.userAgent || "";
  // iPhone/iPod, OR iPadOS 13+ which reports as "Macintosh" but is a touch device.
  const isIosDevice =
    /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && env.maxTouchPoints > 1);
  if (!isIosDevice) return false;
  // Only Safari — reject the iOS wrappers that share WebKit but not the Share→Add flow.
  const isSafari =
    /Safari/.test(ua) && !/(CriOS|FxiOS|EdgiOS|OPiOS|GSA|Chrome|Android)/.test(ua);
  if (!isSafari) return false;
  // Already installed → nothing to add.
  if (env.standalone === true || env.displayModeStandalone) return false;
  return true;
}

function readEnv(): IosEnv {
  if (typeof navigator === "undefined") {
    return { userAgent: "", maxTouchPoints: 0, standalone: false, displayModeStandalone: false };
  }
  const nav = navigator as Navigator & { standalone?: boolean };
  const displayModeStandalone =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(display-mode: standalone)").matches
      : false;
  return {
    userAgent: nav.userAgent || "",
    maxTouchPoints: nav.maxTouchPoints || 0,
    standalone: nav.standalone,
    displayModeStandalone,
  };
}

function hintDismissed(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function persistDismiss(): void {
  try {
    localStorage.setItem(HINT_KEY, "1");
  } catch {
    /* private mode / quota — the in-memory dismiss below still hides it this session */
  }
}

// The iOS Share glyph (square with an up-arrow) — inline so it matches the real toolbar
// icon without a screenshot. Decorative but labelled for SR via the parent.
function ShareGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden focusable="false">
      <path
        d="M12 3v11M12 3l-3.2 3.2M12 3l3.2 3.2"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.5 10.5H5.5A1.5 1.5 0 0 0 4 12v6.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V12a1.5 1.5 0 0 0-1.5-1.5h-1"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// The "Add to Home Screen" glyph — a rounded square with a plus, echoing the row icon
// in the iOS Share sheet.
function AddGlyph() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden focusable="false">
      <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 8.5v7M8.5 12h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function Step({ n, glyph, glyphAria, text }: { n: number; glyph?: React.ReactNode; glyphAria?: string; text: string }) {
  return (
    <li className="flex items-center gap-2.5">
      <span
        className="shrink-0 grid place-items-center rounded-full font-extrabold text-[12px] tabular-nums"
        style={{ width: 22, height: 22, background: "var(--brand-soft)", color: "var(--brand)" }}
        aria-hidden
      >
        {n}
      </span>
      <span className="text-[13px] flex-1" style={{ color: "var(--ink)" }}>
        {text}
      </span>
      {glyph && (
        <span
          className="shrink-0 grid place-items-center rounded-md"
          style={{ width: 30, height: 30, background: "var(--surface)", border: "1px solid var(--line)", color: "var(--sky)" }}
          role="img"
          aria-label={glyphAria}
        >
          {glyph}
        </span>
      )}
    </li>
  );
}

/**
 * Renders the iOS install hint, or `null` when it shouldn't show. Pass `env` to force a
 * platform in tests; in the app it reads the real navigator. Once dismissed (either
 * button) it persists and never shows again.
 */
export function IosInstallHint({ env }: { env?: IosEnv } = {}) {
  const resolved = env ?? readEnv();
  // Compute visibility once on mount (the platform can't change within a session).
  const [dismissed, setDismissed] = useState(false);
  const show = !dismissed && !hintDismissed() && shouldShowIosHint(resolved);
  if (!show) return null;

  const close = () => {
    persistDismiss();
    setDismissed(true);
  };

  return (
    <section
      className="w-full rounded-2xl border-2 px-4 py-3 anim-fadein-up text-left"
      style={{ borderColor: "var(--brand)", background: "var(--card)", borderBottomWidth: 4 }}
      aria-labelledby="ios-hint-title"
    >
      <div className="flex items-start gap-2">
        <span className="text-xl leading-none" aria-hidden>🍎</span>
        <div className="flex-1 min-w-0">
          <h2 id="ios-hint-title" className="font-extrabold text-sm">{t("ios_installTitle")}</h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--muted)" }}>{t("ios_installBody")}</p>
        </div>
      </div>

      <ol className="flex flex-col gap-2 mt-3">
        <Step n={1} glyph={<ShareGlyph />} glyphAria={t("ios_shareAria")} text={t("ios_step1")} />
        <Step n={2} glyph={<AddGlyph />} glyphAria={t("ios_addAria")} text={t("ios_step2")} />
        <Step n={3} text={t("ios_step3")} />
      </ol>

      <div className="flex justify-end mt-2.5">
        <button
          onClick={close}
          className="min-h-[44px] text-[12px] font-extrabold underline underline-offset-2 py-1 px-2"
          style={{ color: "var(--muted)" }}
        >
          {t("ios_gotIt")}
        </button>
      </div>
    </section>
  );
}
