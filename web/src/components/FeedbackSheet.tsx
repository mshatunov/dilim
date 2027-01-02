import { t, tf } from "../domain/i18n";
import { CLOUD, FEEDBACK_EMAIL } from "../lib/config";
import { sendIdea } from "../lib/feedback";
import { SendForm } from "./SendForm";
import { Sheet } from "./Sheet";
import { Button } from "./ui";

declare const __BUILD_DATE__: string;
declare const __BUILD_HASH__: string;
const BUILD = `${__BUILD_DATE__}·${__BUILD_HASH__}`;

function mailtoHref(unitsCompleted: number): string {
  const body = encodeURIComponent(`\n\n— — —\nDilim ${BUILD} · units done: ${unitsCompleted}`);
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent("Dilim feedback")}&body=${body}`;
}

// "Report a problem / suggest", opened from Profile and the Complete screen. With the
// cloud keys it is a form in the app; otherwise a mail link.
export function FeedbackSheet({ unitsCompleted, onClose }: { unitsCompleted: number; onClose: () => void }) {
  return (
    <Sheet title={t("fb_title")} onClose={onClose}>
      <p className="text-sm mb-3">{t("fb_body")}</p>
      <p className="text-[12px] mb-4" style={{ color: "var(--muted)" }}>{t("fb_privacy")}</p>
      {CLOUD ? (
        <SendForm label={t("fb_placeholder")} canSend={(text) => text.trim() !== ""} send={(text) => sendIdea(text, unitsCompleted)} onClose={onClose} />
      ) : (
        <div className="flex flex-col gap-2.5">
          <a href={mailtoHref(unitsCompleted)} className="block">
            <Button variant="ghost" block>{t("fb_email")}</Button>
          </a>
          <Button variant="ghost" onClick={onClose} block>{t("fb_close")}</Button>
        </div>
      )}
      <p className="text-[11px] mt-3 text-center tabular-nums" style={{ color: "var(--muted)" }}>{tf("pr_build", { v: BUILD })}</p>
    </Sheet>
  );
}
