import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTabTrap } from "../lib/keys";

// Bottom-sheet dialog. Rendered at the end of <body>, so lesson shortcuts never see
// what is typed in it. Escape is taken in the capture phase: it closes only the sheet.
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  useTabTrap(panel);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close.current();
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center"
      style={{ background: "rgba(0,0,0,.5)" }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={panel}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] max-h-[90dvh] overflow-y-auto rounded-t-3xl p-5 anim-slideup outline-none pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        style={{ background: "var(--surface)", color: "var(--ink)" }}
      >
        <h2 id={titleId} className="font-display text-xl mb-2">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
