// RepairSheet — the one-time streak-repair offer (WF09). Shown as a focus-managed
// bottom-sheet interstitial when a live streak broke within the 48h window
// (canRepairStreak). Mirrors the OutOfHeartsSheet dialog structure + the "Streak
// saved ❄️" loss-aversion beat: restore the previous streak for a gem cost that
// scales with the length lost. Repair is idempotent + single-fire in the domain
// (repairStreak), so the UI just wires the two choices.
import { useEffect, useRef, useState } from "react";
import * as P from "../domain/progress";
import { useApp } from "../store/AppStore";
import { t, tf } from "../domain/i18n";
import { track } from "../lib/analytics";
import { confetti } from "./effects";
import { Button } from "./ui";
import { useTabTrap } from "../lib/keys";

export function RepairSheet({ onClose }: { onClose: () => void }) {
  const { state, commit } = useApp();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [done, setDone] = useState(false);
  // Priced once from entry-time state so the copy + charge agree even as gems change.
  const lost = state.streak.lastStreak ?? 0;
  const cost = P.repairCostGems(lost);
  const canAfford = state.gems >= cost;

  useTabTrap(sheetRef);

  // Focus the sheet on mount; restore focus to the previously-focused element on close.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    sheetRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const doRepair = () => {
    const ok = commit((d) => P.repairStreak(d));
    if (ok) {
      // Bucketed, anonymous — the days lost, not a raw ongoing count.
      track({ name: "streak_repaired", days: lost });
      confetti();
      setDone(true);
    }
  };
  const dismiss = () => {
    commit((d) => P.dismissRepair(d));
    onClose();
  };

  // Success beat: a brief "Streak restored! 🔥" confirmation, then dismiss.
  if (done) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: "rgba(0,0,0,.5)" }} role="dialog" aria-modal="true" aria-label={t("repair_done")}>
        <div
          ref={sheetRef}
          tabIndex={-1}
          className="w-full max-w-[480px] rounded-t-3xl p-6 anim-slideup outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center"
          style={{ background: "var(--surface)" }}
        >
          <div className="text-5xl anim-pop" aria-hidden>🔥</div>
          <h2 className="font-display text-xl mt-2" role="status" aria-live="polite">{t("repair_done")}</h2>
          <Button block size="lg" className="mt-4" onClick={onClose}>{t("cp_continue")}</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" style={{ background: "rgba(0,0,0,.5)" }} role="dialog" aria-modal="true" aria-label={tf("repair_title", { n: lost })}>
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="w-full max-w-[480px] rounded-t-3xl p-5 anim-slideup outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)" }}
      >
        <div className="text-4xl text-center" aria-hidden>💔</div>
        <h2 className="font-display text-xl mb-1 mt-1 text-center">{tf("repair_title", { n: lost })}</h2>
        <p className="text-sm mb-4 text-center" style={{ color: "var(--muted)" }}>{tf("repair_body", { gems: cost })}</p>
        <div className="flex flex-col gap-2.5">
          <Button block size="lg" variant="gold" disabled={!canAfford} onClick={doRepair}>
            {tf("repair_cta", { gems: cost })}
          </Button>
          {!canAfford && (
            <p className="text-[12px] text-center m-0" style={{ color: "var(--muted)" }}>{tf("repair_cantAfford", { gems: cost })}</p>
          )}
          <button
            onClick={dismiss}
            className="rounded-2xl border-2 px-4 py-3 font-bold text-center"
            style={{ borderColor: "var(--line)", background: "var(--card)", color: "var(--muted)" }}
          >
            {t("repair_dismiss")}
          </button>
        </div>
      </div>
    </div>
  );
}
