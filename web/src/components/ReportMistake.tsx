import { useState } from "react";
import type { Answer } from "../domain/grade";
import { t } from "../domain/i18n";
import type { Exercise } from "../domain/types";
import { CLOUD } from "../lib/config";
import { sendMistake, type MistakeReason } from "../lib/feedback";
import { SendForm } from "./SendForm";
import { Sheet } from "./Sheet";

// "Found a mistake" on every question. `open` lives in the player: it pauses auto-advance.
export function ReportMistake({ ex, answer, wrong, open, setOpen }: {
  ex: Exercise;
  answer: Answer;
  wrong: boolean; // graded as a miss
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  if (!CLOUD) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="-my-3 pl-2 min-h-[44px] shrink-0 text-[12px] font-extrabold"
        style={{ color: "var(--muted)" }}
      >
        <span aria-hidden="true">🚩 </span>{t("rp_open")}
      </button>
      {open && <ReportSheet ex={ex} answer={answer} wrong={wrong} onClose={() => setOpen(false)} />}
    </>
  );
}

function ReportSheet({ ex, answer, wrong, onClose }: { ex: Exercise; answer: Answer; wrong: boolean; onClose: () => void }) {
  const [reason, setReason] = useState<MistakeReason | null>(null);
  const reasons: MistakeReason[] = [...(wrong && answer.length > 0 ? (["answer_ok"] as const) : []), "translation", "audio", "other"];
  return (
    <Sheet title={t("rp_title")} onClose={onClose}>
      <SendForm
        label={t(reason === "other" ? "rp_commentOther" : "rp_comment")}
        canSend={(text) => reason !== null && (reason !== "other" || text.trim() !== "")}
        send={(text) => sendMistake(ex, answer, reason!, text)}
        onClose={onClose}
      >
        <div role="group" aria-label={t("rp_title")} className="flex flex-col gap-2 mb-3">
          {reasons.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              onClick={() => setReason(r)}
              className="text-left rounded-2xl border-2 px-4 min-h-[48px] font-bold"
              style={{
                borderColor: reason === r ? "var(--sky)" : "var(--line)",
                background: reason === r ? "var(--sky-soft)" : "var(--card)",
                color: reason === r ? "var(--sky-text)" : "var(--ink)",
              }}
            >
              {t(`rp_${r}`)}
            </button>
          ))}
        </div>
        <p className="text-[12px] mb-3" style={{ color: "var(--muted)" }}>{t("rp_privacy")}</p>
      </SendForm>
    </Sheet>
  );
}
