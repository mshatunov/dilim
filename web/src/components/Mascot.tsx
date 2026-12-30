// Nar — the Dilim mascot. An ORIGINAL pomegranate character (Azerbaijan's
// national fruit). Not derived from any third-party mascot art.
import { t } from "../domain/i18n";

export function Mascot({ size = 120, mood = "happy" }: { size?: number; mood?: "happy" | "neutral" | "cheer" }) {
  return (
    <svg
      viewBox="0 0 120 132"
      width={size}
      height={(size * 132) / 120}
      role="img"
      aria-label={t("mascot_aria")}
      className={mood === "cheer" ? "anim-floaty" : ""}
    >
      <ellipse cx="60" cy="124" rx="32" ry="6" fill="rgba(0,0,0,.10)" />
      {/* crown / calyx */}
      <path d="M60 16 C60 8 67 4 73 7 C71 14 66 18 60 19 Z" fill="var(--green)" />
      <path d="M53 15 C51 7 44 5 40 9 C44 14 48 17 54 17 Z" fill="var(--green-d)" />
      <path d="M67 15 C70 9 76 9 78 13 C74 16 70 17 66 16 Z" fill="var(--green-d)" />
      {/* body */}
      <circle cx="60" cy="74" r="46" fill="var(--brand)" />
      <circle cx="60" cy="74" r="46" fill="url(#narSheen)" />
      {/* seed hints */}
      <circle cx="46" cy="86" r="3" fill="#ffd2dc" opacity=".5" />
      <circle cx="74" cy="86" r="3" fill="#ffd2dc" opacity=".5" />
      <circle cx="60" cy="94" r="3" fill="#ffd2dc" opacity=".5" />
      {/* eyes */}
      <circle cx="47" cy="68" r="7" fill="#fff" />
      <circle cx="73" cy="68" r="7" fill="#fff" />
      <circle cx={mood === "cheer" ? 48 : 47} cy="69" r="3.4" fill="#2b2030" />
      <circle cx={mood === "cheer" ? 74 : 73} cy="69" r="3.4" fill="#2b2030" />
      <circle cx="45.5" cy="67" r="1.2" fill="#fff" />
      <circle cx="71.5" cy="67" r="1.2" fill="#fff" />
      {/* cheeks */}
      <circle cx="42" cy="80" r="4.5" fill="#ff7d98" opacity=".55" />
      <circle cx="78" cy="80" r="4.5" fill="#ff7d98" opacity=".55" />
      {/* mouth */}
      {mood === "cheer" ? (
        <path d="M49 82 q11 14 22 0 q-11 6 -22 0 Z" fill="#7a1228" />
      ) : mood === "happy" ? (
        <path d="M50 83 q10 11 20 0" stroke="#7a1228" strokeWidth="3" fill="none" strokeLinecap="round" />
      ) : (
        <path d="M53 85 q7 5 14 0" stroke="#7a1228" strokeWidth="3" fill="none" strokeLinecap="round" />
      )}
      <defs>
        <radialGradient id="narSheen" cx="38%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#ff6f8a" stopOpacity=".8" />
          <stop offset="55%" stopColor="#c0143c" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
  );
}

// First-run Home coachmark — orients a brand-new learner to the HUD economy and
// points them at the first lesson, fronted by Nar for warmth. Dismissible once;
// Home gates it on `state.tutorialSeen` and persists the flag on dismiss. The
// legend names ❤️ / 🔥 / 💎 (the three HUD systems shown unexplained on first
// view). Plain text only — no exercise/answer copy is hardcoded.
export function Coachmark({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div
      className="mx-4 mb-5 rounded-2xl border-2 p-4 anim-pop flex items-start gap-3"
      style={{ background: "var(--card)", borderColor: "var(--brand)", borderBottomWidth: 4 }}
      role="region"
      aria-label={t("coach_tapStart")}
    >
      <div className="shrink-0">
        <Mascot size={56} mood="cheer" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-display font-extrabold text-[15px] flex items-center gap-1.5">
          <span aria-hidden>👇</span> {t("coach_tapStart")}
        </div>
        <button
          onClick={onDismiss}
          className="relative after:absolute after:-inset-2 mt-2 rounded-full border-2 px-3 py-1 text-[12px] font-extrabold"
          style={{ borderColor: "var(--line)", color: "var(--ink)" }}
        >
          {t("coach_gotIt")}
        </button>
      </div>
    </div>
  );
}
