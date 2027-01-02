import { useState, type ReactNode } from "react";
import { t } from "../domain/i18n";
import { MESSAGE_MAX } from "../lib/feedback";
import { Button } from "./ui";

// Text field + Send, shared by the feedback and mistake sheets.
export function SendForm({ label, canSend, send, onClose, children }: {
  label: string;
  canSend: (text: string) => boolean;
  send: (text: string) => Promise<void>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"edit" | "sending" | "sent" | "failed">("edit");

  if (status === "sent") {
    return (
      <>
        <p role="status" className="text-base font-bold mb-4">{t("fb_sent")}</p>
        <Button block onClick={onClose}>{t("fb_close")}</Button>
      </>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (status === "sending" || !canSend(text)) return;
        setStatus("sending");
        send(text).then(() => setStatus("sent"), () => setStatus("failed"));
      }}
    >
      {children}
      {/* 16px or larger: iOS zooms the page into smaller fields. */}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        maxLength={MESSAGE_MAX}
        rows={3}
        placeholder={label}
        aria-label={label}
        className="w-full rounded-2xl border-2 px-4 py-3 text-base outline-none resize-none mb-3"
        style={{ borderColor: "var(--line-strong)", background: "var(--card)", color: "var(--ink)" }}
      />
      {status === "failed" && (
        <p role="alert" className="text-sm font-bold mb-3" style={{ color: "var(--danger-text)" }}>{t("fb_failed")}</p>
      )}
      <div className="flex flex-col gap-2.5">
        <Button type="submit" block disabled={status === "sending" || !canSend(text)}>
          {t(status === "sending" ? "fb_sending" : "fb_send")}
        </Button>
        <Button type="button" variant="ghost" block onClick={onClose}>{t("fb_close")}</Button>
      </div>
    </form>
  );
}
