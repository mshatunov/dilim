// QuestCard — the compact daily-quests surface on Home (WF09). A collapsible card
// listing today's three quests with progress bars and a per-quest Claim action, plus
// the "all three" bonus chest. Reads the live set from ProgressState; claiming goes
// through the domain (claimQuest/claimQuestBonus — idempotent) via commit, then pops
// a brief reward flourish and announces the payout in a live region.
//
// A11y: the quests are a real <ul>/<li> list; each claim announces "+N gems" via a
// polite live region; the collapse toggle is a labelled button with aria-expanded.
// All motion (the claim pop) is reduced-motion-gated in CSS (§ WF09).
import { memo, useState } from "react";
import type { DailyQuest, DailyQuests } from "../domain/types";
import * as Q from "../domain/quests";
import { useApp } from "../store/AppStore";
import { t, tf } from "../domain/i18n";
import { track } from "../lib/analytics";
import { haptic } from "./effects";

// Short "how to" hint keys exist only for the quests whose title isn't self-evident.
const HINT_KEYS: Record<string, string> = {
  perfect_lesson: "quest_perfect_lesson_hint",
  perfect_lesson_2: "quest_perfect_lesson_2_hint",
};

function QuestRow({
  quest,
  onClaim,
  justClaimed,
}: {
  quest: DailyQuest;
  onClaim: (id: string) => void;
  justClaimed: boolean;
}) {
  const pct = Math.min(100, Math.round((quest.progress / quest.target) * 100));
  const claimable = Q.isQuestClaimable(quest);
  const hintKey = HINT_KEYS[quest.id];
  return (
    <li className="rounded-xl border-2 px-3 py-2.5" style={{ borderColor: quest.claimed ? "var(--green)" : "var(--line)", background: "var(--card)", borderBottomWidth: 4 }}>
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <div className="font-extrabold text-[13px] leading-tight">{t(`quest_${quest.id}_title`)}</div>
          {hintKey && !quest.claimed && (
            <div className="text-[11px] leading-tight" style={{ color: "var(--muted)" }}>{t(hintKey)}</div>
          )}
        </div>
        {quest.claimed ? (
          <span className={`shrink-0 text-[12px] font-extrabold ${justClaimed ? "wf9-claim-pop" : ""}`} style={{ color: "var(--green-text)" }}>
            ✓ {t("quests_claimed")}
          </span>
        ) : claimable ? (
          <button
            onClick={() => onClaim(quest.id)}
            className="shrink-0 min-h-[44px] rounded-full px-3 py-1 text-[12px] font-extrabold anim-bob"
            style={{ background: "var(--gold-soft)", color: "var(--gold-text)", border: "2px solid var(--gold)" }}
            aria-label={`${t("quests_claim")} ${t(`quest_${quest.id}_title`)} · ${tf("quests_reward", { n: quest.reward })}`}
          >
            {t("quests_claim")} · {tf("quests_reward", { n: quest.reward })}
          </button>
        ) : (
          <span className="shrink-0 text-[12px] font-extrabold tabular-nums" style={{ color: "var(--muted)" }}>
            {quest.progress}/{quest.target}
          </span>
        )}
      </div>
      {/* progress track — decorative (the count/claim state above carries meaning) */}
      {!quest.claimed && (
        <div className="h-1.5 rounded-full overflow-hidden mt-1.5" style={{ background: "var(--line)" }} aria-hidden>
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{ width: `${pct}%`, background: claimable ? "var(--gold)" : "var(--sky)" }}
          />
        </div>
      )}
    </li>
  );
}

function QuestCardImpl({ set }: { set: DailyQuests }) {
  const { commit } = useApp();
  const [collapsed, setCollapsed] = useState(false);
  // Live-region announcement text + which quest just popped (for the flourish).
  const [announce, setAnnounce] = useState("");
  const [poppedId, setPoppedId] = useState<string | null>(null);

  const done = Q.questsCompletedCount(set);
  const total = set.quests.length;
  const bonusClaimable = Q.isBonusClaimable(set);

  const claim = (id: string) => {
    const paid = commit((d) => Q.claimQuest(d, id));
    if (paid > 0) {
      haptic(10);
      setPoppedId(id);
      setAnnounce(tf("quests_claimedAria", { n: paid }));
      const q = set.quests.find((x) => x.id === id);
      track({ name: "quest_claimed", kind: q?.kind ?? "unknown" });
      // If that claim completed all three, the bonus becomes available — the "all
      // done" analytics beat fires once here (the UI reveals the bonus button).
      if (set.quests.every((x) => x.claimed || x.id === id)) track({ name: "quests_all_done" });
    }
  };

  const claimBonus = () => {
    const paid = commit((d) => Q.claimQuestBonus(d));
    if (paid > 0) {
      haptic(10);
      setAnnounce(tf("quests_claimedAria", { n: paid }));
    }
  };

  return (
    <section className="mx-4 mb-6 rounded-2xl border-2 px-4 py-3" style={{ background: "var(--surface)", borderColor: "var(--line)", borderBottomWidth: 4 }}>
      <div className="flex items-center justify-between">
        <h2 className="font-display text-[15px] flex items-center gap-1.5">
          <span aria-hidden>🎯</span> {t("quests_title")}
        </h2>
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-extrabold tabular-nums" style={{ color: "var(--muted)" }}>
            {tf("quests_progress", { done, total })}
          </span>
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? t("quests_expand") : t("quests_collapse")}
            className="w-11 h-11 -my-2 -mr-2 grid place-items-center text-lg leading-none"
            style={{ color: "var(--muted)" }}
          >
            <span aria-hidden>{collapsed ? "▸" : "▾"}</span>
          </button>
        </div>
      </div>

      {/* polite live region — announces each claim's payout (final value only).
          Mounted only once there IS a message so the initial Home render carries no
          idle live region (the HUD owns its own per-counter aria); role="status"
          announces the freshly-inserted text on claim. */}
      {announce && <div role="status" aria-live="polite" className="sr-only">{announce}</div>}

      {!collapsed && (
        <>
          <ul className="flex flex-col gap-2 mt-2.5 list-none p-0 m-0">
            {set.quests.map((q) => (
              <QuestRow key={q.id} quest={q} onClaim={claim} justClaimed={poppedId === q.id} />
            ))}
          </ul>

          {bonusClaimable && (
            <button
              onClick={claimBonus}
              className="w-full mt-2.5 rounded-xl border-2 px-4 py-2.5 font-extrabold anim-bob flex items-center justify-center gap-2"
              style={{ background: "var(--gold-soft)", borderColor: "var(--gold)", color: "var(--gold-text)", borderBottomWidth: 4 }}
              aria-label={`${t("quests_bonusClaim")} · ${tf("quests_reward", { n: set.bonusReward })}`}
            >
              <span className="text-lg" aria-hidden>🎁</span> {t("quests_bonusTitle")} {tf("quests_reward", { n: set.bonusReward })}
            </button>
          )}
        </>
      )}
    </section>
  );
}

export const QuestCard = memo(QuestCardImpl);
