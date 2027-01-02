import { useState } from "react";
import { t } from "../domain/i18n";
import { track } from "../lib/analytics";
import { FEEDBACK_AVAILABLE } from "../lib/config";
import type { Tab } from "./Chrome";
import { FeedbackSheet } from "./FeedbackSheet";

// A slim tab on the column's right edge. It stays inside the page's side padding,
// so it never covers a card's own buttons.
export function FeedbackTab({ page }: { page: Tab }) {
  const [open, setOpen] = useState(false);
  if (!FEEDBACK_AVAILABLE) return null;
  return (
    <div className="sticky top-[68dvh] h-0 z-[5] flex justify-end pointer-events-none">
      <button
        type="button"
        onClick={() => { track({ name: "feedback_open" }); setOpen(true); }}
        aria-label={t("rp_open")}
        title={t("rp_open")}
        className="group pointer-events-auto w-6 h-14 shrink-0 flex items-center justify-end"
      >
        <span
          aria-hidden
          className="w-3.5 h-10 grid place-items-center rounded-l-lg border border-r-0 text-[9px] opacity-60 group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ background: "var(--card)", borderColor: "var(--line-strong)" }}
        >
          🚩
        </span>
      </button>
      {open && <FeedbackSheet page={page} onClose={() => setOpen(false)} />}
    </div>
  );
}
