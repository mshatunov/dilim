import { useState } from "react";
import { t, tf } from "../domain/i18n";
import { isLessonDone } from "../domain/progress";
import { CLOUD, FEEDBACK_EMAIL } from "../lib/config";
import { currentPlace, sendIdea, type Page, type Place } from "../lib/feedback";
import { useApp } from "../store/AppStore";
import { SendForm } from "./SendForm";
import { Sheet } from "./Sheet";
import { Button } from "./ui";

declare const __BUILD_DATE__: string;
declare const __BUILD_HASH__: string;
const BUILD = `${__BUILD_DATE__}·${__BUILD_HASH__}`;

const PAGE_NAME: Record<Page, string> = {
  home: "nav_learn", map: "nav_map", practice: "nav_practice", words: "nav_words", profile: "nav_profile", complete: "fb_pageComplete",
};

function mailtoHref(unitsCompleted: number, place: Place): string {
  const body = encodeURIComponent(`\n\n— — —\nDilim ${BUILD} · units done: ${unitsCompleted}\nPage: ${place.page} · ${place.seen}`);
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent("Dilim feedback")}&body=${body}`;
}

// "Report a problem / suggest", opened from the edge tab, Profile and the Complete screen. With the
// cloud keys it is a form in the app; otherwise a mail link.
export function FeedbackSheet({ page, onClose }: { page: Page; onClose: () => void }) {
  const { state, course } = useApp();
  const [place] = useState(() => currentPlace(page));
  const unitsCompleted = course.units.filter((u) => u.lessons.every((l) => isLessonDone(state, l.id))).length;
  return (
    <Sheet title={t("fb_title")} onClose={onClose}>
      <p className="text-sm mb-3">{t("fb_body")}</p>
      <p className="text-[12px] mb-1" style={{ color: "var(--muted)" }}>{t("fb_privacy")}</p>
      <p className="text-[12px] font-bold mb-4" style={{ color: "var(--muted)" }}><span aria-hidden>📍 </span>{tf("fb_page", { p: t(PAGE_NAME[page]) })}</p>
      {CLOUD ? (
        <SendForm label={t("fb_placeholder")} canSend={(text) => text.trim() !== ""} send={(text) => sendIdea(text, unitsCompleted, place)} onClose={onClose} />
      ) : (
        <div className="flex flex-col gap-2.5">
          <a href={mailtoHref(unitsCompleted, place)} className="block">
            <Button variant="ghost" block>{t("fb_email")}</Button>
          </a>
          <Button variant="ghost" onClick={onClose} block>{t("fb_close")}</Button>
        </div>
      )}
      <p className="text-[11px] mt-3 text-center tabular-nums" style={{ color: "var(--muted)" }}>{tf("pr_build", { v: BUILD })}</p>
    </Sheet>
  );
}
