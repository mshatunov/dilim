// native.ts — bridge to the iOS shell (../ios). The shell is a WKWebView that
// registers the `dilim` script-message handler; its presence IS the platform check,
// so on the web every call here is a no-op and no behaviour changes.
import { t, type FromLang } from "../domain/i18n";
import { reminderCopy, type ReminderState } from "./reminders";

interface Bridge {
  postMessage: (msg: unknown) => Promise<unknown>;
}

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { webkit?: { messageHandlers?: { dilim?: Bridge } } };
  return w.webkit?.messageHandlers?.dilim ?? null;
}

export function isNative(): boolean {
  return bridge() !== null;
}

// Resolves to null off-native or when the shell rejects — callers never throw.
async function call(type: string, payload: Record<string, unknown> = {}): Promise<unknown> {
  try {
    return (await bridge()?.postMessage({ type, ...payload })) ?? null;
  } catch {
    return null;
  }
}

export function nativeHaptic(ms: number): void {
  void call("haptic", { ms });
}

// Second copy of the progress blob in UserDefaults: WebKit may evict localStorage
// under storage pressure. The shell restores it before the page boots. null = erased.
export function mirrorProgress(json: string | null): void {
  void call("persist", { json });
}

// iOS share sheet. False when not handled, so callers keep their web path.
export async function nativeShare(blob: Blob, text: string): Promise<boolean> {
  if (!isNative()) return false;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return (await call("share", { png: btoa(bin), text })) === true;
}

/* ---------- sign-in ---------- */
export const NATIVE_REDIRECT = "dilim://auth";

// Opens the system sign-in sheet. Resolves to the callback address, or null when
// the learner closes the sheet; rejects when the shell could not run it.
export async function nativeAuthorize(url: string): Promise<string | null> {
  const back = await bridge()?.postMessage({ type: "authorize", url });
  return typeof back === "string" ? back : null;
}

/* ---------- daily reminder ---------- */
const KEY = "dilim.nativeReminder.v1";
export const REMINDER_HOUR = 19;

export function nativeReminderOn(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function setOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable — the reminder simply stays off */
  }
}

// Asks for permission; true once reminders are on.
export async function enableNativeReminder(): Promise<boolean> {
  const granted = (await call("notifyRequest")) === true;
  setOn(granted);
  if (granted && last) syncNativeReminder(last); // plan now: the app may be closed next
  return granted;
}

export function disableNativeReminder(): void {
  setOn(false);
  void call("notifyCancel");
}

export interface ReminderPlan {
  hour: number;
  skipToday: boolean;
  title: string;
  first: string;
  rest: string;
}

// Pure. The first reminder can speak about today's state; later ones use the generic
// copy, because a streak or due count frozen now would be wrong by then.
export function reminderPlan(s: ReminderState & { practicedToday: boolean }): ReminderPlan {
  const variant = s.streakAtRisk ? "streak" : s.wordsDue > 0 ? "due" : "generic";
  const vars = { streakDays: s.streakDays, dueCount: s.wordsDue };
  const lang: FromLang = s.fromLang;
  return {
    hour: REMINDER_HOUR,
    skipToday: s.practicedToday,
    title: t("rem_title", lang),
    first: s.practicedToday ? t("rem_generic", lang) : reminderCopy(variant, vars, lang).body,
    rest: t("rem_generic", lang),
  };
}

let last: (ReminderState & { practicedToday: boolean }) | null = null;

export function syncNativeReminder(s: ReminderState & { practicedToday: boolean }): void {
  last = s;
  if (!isNative() || !nativeReminderOn()) return;
  void call("notifySchedule", { ...reminderPlan(s) });
}
