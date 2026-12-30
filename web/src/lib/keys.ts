// keys.ts: which lesson shortcuts may fire, and where keyboard focus goes.
import { useEffect, type RefObject } from "react";

// A shortcut must not steal a key from the control that has focus: Enter presses a
// focused button, and letters typed into a field are text.
export function keyTarget(e: { target: EventTarget | null }): "field" | "control" | "page" {
  const el = e.target instanceof Element ? e.target : null;
  if (el?.closest("input, textarea, select")) return "field";
  return el?.closest("button, a[href]") ? "control" : "page";
}

// A tapped option is disabled or removed, and focus drops to the page: Enter then did
// nothing until the next click. Give it back to the lesson after each change.
export function useKeepFocus(root: RefObject<HTMLElement | null>, deps: unknown[]): void {
  useEffect(() => {
    const el = document.activeElement as HTMLButtonElement | null;
    if (!el || el === document.body || el.disabled) root.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])';

// Tab stays inside an open dialog. Every step is ours: Safari's own Tab skips buttons
// and would leave the dialog.
export function useTabTrap(panel: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const box = panel.current;
      if (e.key !== "Tab" || !box) return;
      e.preventDefault();
      const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? items.length - 1 : at - 1) : (at + 1) % items.length;
      (items[next] ?? box).focus();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [panel]);
}
