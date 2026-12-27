import type { ButtonHTMLAttributes, CSSProperties, HTMLAttributes, ReactNode } from "react";

type Variant = "green" | "brand" | "sky" | "danger" | "gold" | "ghost";

// Canonical mobile content width. Authored once here; the page-shell wrapper
// (Screen) and any other 480px reference should pull from this constant so the
// breakpoint changes in a single place.
export const MAX_W = "max-w-[480px]";

// Button faces carry white text (except gold/ghost), so each `bg` must clear WCAG
// AA against #fff. green/danger use the deeper -d token as the face for that reason;
// the 3D drop shadow goes a shade darker still.
const FACE: Record<Variant, { bg: string; shadow: string; color?: string }> = {
  green: { bg: "var(--green-d)", shadow: "color-mix(in srgb, var(--green-d) 80%, black)" },
  brand: { bg: "var(--brand)", shadow: "color-mix(in srgb, var(--brand) 80%, black)" },
  sky: { bg: "var(--sky)", shadow: "var(--sky-d)" },
  danger: { bg: "var(--danger)", shadow: "var(--danger-d)" },
  gold: { bg: "var(--gold)", shadow: "var(--gold-d)", color: "#3a2b00" },
  ghost: { bg: "var(--surface)", shadow: "var(--line-strong)" },
};

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  block?: boolean;
  size?: "md" | "lg";
}

export function Button({ variant = "green", block, size = "md", style, className = "", children, ...rest }: BtnProps) {
  const f = FACE[variant];
  const ghost = variant === "ghost";
  return (
    <button
      {...rest}
      className={`btn3d ${block ? "w-full" : ""} ${size === "lg" ? "text-[17px] py-4 px-6" : "text-[15px] py-3 px-5"} uppercase ${className}`}
      style={{
        background: f.bg,
        boxShadow: `0 4px 0 0 ${f.shadow}`,
        color: ghost ? "var(--sky-text)" : f.color ?? "#fff",
        border: ghost ? "2px solid var(--line-strong)" : "none",
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl border-2 p-4 ${className}`}
      style={{ background: "var(--card)", borderColor: "var(--line)" }}
    >
      {children}
    </div>
  );
}

// OptionButton — the shared "pill with a thick bottom border + active accent"
// idiom (lang/theme toggles, goal pickers, MC choices). Border/bg/color derive
// from the accent token trio (--<accent> / --<accent>-soft / --<accent>-d); the
// active accent fills the selected state. Layout (flex-1, justify-between, …)
// stays per-call-site via className. Forwards aria-pressed and the rest of the
// native button props.
type Accent = "sky" | "green";
const ACCENT: Record<Accent, { base: string; soft: string; deep: string }> = {
  sky: { base: "var(--sky)", soft: "var(--sky-soft)", deep: "var(--sky-text)" },
  green: { base: "var(--green)", soft: "var(--green-soft)", deep: "var(--green-text)" },
};

interface OptionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
  accent?: Accent;
}

export function OptionButton({ active, accent = "sky", className = "", style, children, ...rest }: OptionButtonProps) {
  const a = ACCENT[accent];
  return (
    <button
      {...rest}
      className={`rounded-xl border-2 py-2 px-3 font-extrabold text-sm anim-pop transition-[background,border-color,color] ${className}`}
      style={{
        borderColor: active ? a.base : "var(--line)",
        borderBottomWidth: 4,
        background: active ? a.soft : "var(--card)",
        color: active ? a.deep : "var(--ink)",
        ...style,
      }}
    >
      {children}
    </button>
  );
}

// Stat — the shared big-value-over-small-label tile (ProgressMap, Practice,
// Profile, Complete all reimplemented this). Bare variant = value over a muted
// uppercase label. `boxed` adds the card wrapper Profile/Complete use; `tone`
// colors the value (accepts a CSS color OR the "gold"/"green" shorthands that
// also tint the card border when boxed); `i` drives the --i fade-in stagger.
const STAT_TONE: Record<string, { color: string; border: string }> = {
  gold: { color: "var(--gold-text)", border: "var(--gold)" },
  green: { color: "var(--green-text)", border: "var(--green)" },
};

export function Stat({
  label,
  value,
  boxed = false,
  tone,
  i,
}: {
  label: ReactNode;
  value: ReactNode;
  boxed?: boolean;
  tone?: string;
  i?: number;
}) {
  const preset = tone ? STAT_TONE[tone] : undefined;
  const valueColor = preset ? preset.color : tone ?? "var(--ink)";
  const labelEl = <div className="text-[10px] uppercase tracking-wide" style={{ color: "var(--muted)" }}>{label}</div>;
  const valueEl = (
    <div className="font-display font-extrabold text-2xl leading-tight tabular-nums" style={{ color: valueColor }}>
      {value}
    </div>
  );
  if (!boxed) {
    return (
      <div>
        {valueEl}
        {labelEl}
      </div>
    );
  }
  return (
    <div
      className={`flex-1 rounded-2xl border-2 p-3 text-center ${i != null ? "anim-fadein-up" : ""}`}
      aria-label={typeof label === "string" && (typeof value === "string" || typeof value === "number") ? `${label}: ${value}` : undefined}
      style={{
        background: "var(--card)",
        borderColor: preset ? preset.border : "var(--line)",
        borderBottomWidth: 4,
        ...(i != null ? ({ ["--i" as string]: i } as CSSProperties) : {}),
      }}
    >
      {labelEl}
      {valueEl}
    </div>
  );
}

// Screen — the mobile page-shell frame (max-w + centered column). `center`
// vertically/horizontally centers a single payload (Onboarding/Complete/error).
export function Screen({
  children,
  center = false,
  className = "",
  ...rest
}: { children: ReactNode; center?: boolean } & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={`${MAX_W} mx-auto min-h-dvh flex flex-col ${center ? "items-center justify-center text-center" : ""} ${className}`}
    >
      {children}
    </div>
  );
}

// ProgressBar — the shared track (Hud daily-goal, LessonPlayer top bar,
// ProgressMap unit bars). Clamps 0–100, owns the progressbar role + aria, and
// accepts an optional `valueText` so callers can announce position ("3 of 12")
// instead of a bare percent (SRs don't reliably announce silent valuenow bumps).
export function ProgressBar({
  pct,
  tone = "green",
  className = "",
  valueText,
  label,
}: {
  pct: number;
  tone?: string;
  className?: string;
  valueText?: string;
  label?: string;
}) {
  return (
    <div className={`h-4 rounded-full overflow-hidden ${className}`} style={{ background: "var(--line)" }}
      role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}
      aria-valuetext={valueText} aria-label={label}>
      <div
        className="h-full rounded-full transition-[width] duration-300 relative"
        style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: `var(--${tone})` }}
      >
        <span className="absolute left-2 right-2 top-[3px] h-1 rounded-full" style={{ background: "rgba(255,255,255,.4)" }} />
      </div>
    </div>
  );
}
