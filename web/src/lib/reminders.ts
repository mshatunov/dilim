// reminders.ts — local, best-effort daily-reminder scheduling (WF09 Notifications
// v2). NO push server, NO backend, NO new dependency: this is the browser
// Notification API + a same-session timer only, feature-detected and degrading
// SILENTLY where notifications are unsupported or denied (iOS Safari PWAs, etc.).
//
// The DECISION logic (`decideReminder`) is pure and injectable so every rule —
// quiet hours (no fire 22:00–09:00 local), at most one per local day, permission
// state, and the state-keyed copy variant (streak-at-risk > words-due > generic) —
// is unit-tested with no environment. The side-effecting `scheduleReminder`/
// `showReminderNow` wrap it and are guarded so they no-op cleanly off-browser.
//
// Honest scope: a closed PWA can't wake itself without a push server (out of
// scope by the zero-cost/no-backend invariant), so this fires a nudge only while a
// tab is open to reach the next eligible slot, and is otherwise a no-op. It never
// throws into the app.
import { t, tf, type FromLang } from "../domain/i18n";
import { track } from "./analytics";

// Quiet hours: never fire before 09:00 or at/after 22:00 LOCAL time. Kind app —
// no late-night or early-morning buzzes.
export const QUIET_START_HOUR = 22; // 22:00 and later is quiet
export const QUIET_END_HOUR = 9; // before 09:00 is quiet

export type ReminderVariant = "streak" | "due" | "generic";

// Inputs the decision needs. All plain values so the caller (or a test) supplies
// them — no clock/permission/storage reads inside the pure fn.
export interface ReminderContext {
  now: Date; // current local time
  permission: NotificationPermission | "unsupported"; // Notification.permission (or unsupported)
  lastShownDate: string | null; // YYYY-MM-DD a reminder last fired (local), or null
  todayDate: string; // YYYY-MM-DD local "today"
  streakAtRisk: boolean; // has a live streak but hasn't practiced today
  wordsDue: number; // count of words due for review
}

export interface ReminderDecision {
  show: boolean;
  variant: ReminderVariant;
  reason: "ok" | "unsupported" | "not-granted" | "quiet-hours" | "already-today";
}

// True when the local hour falls inside quiet hours (before 09:00 OR 22:00+).
export function inQuietHours(now: Date): boolean {
  const h = now.getHours();
  return h < QUIET_END_HOUR || h >= QUIET_START_HOUR;
}

// Choose the copy variant from state: an at-risk streak is the strongest hook, then
// words waiting to review, else a gentle generic nudge.
export function pickVariant(ctx: Pick<ReminderContext, "streakAtRisk" | "wordsDue">): ReminderVariant {
  if (ctx.streakAtRisk) return "streak";
  if (ctx.wordsDue > 0) return "due";
  return "generic";
}

// The pure gate: decide whether to fire a reminder now and with which variant.
// Order of checks mirrors the rules so `reason` is the FIRST failing guard.
export function decideReminder(ctx: ReminderContext): ReminderDecision {
  const variant = pickVariant(ctx);
  if (ctx.permission === "unsupported") return { show: false, variant, reason: "unsupported" };
  if (ctx.permission !== "granted") return { show: false, variant, reason: "not-granted" };
  if (inQuietHours(ctx.now)) return { show: false, variant, reason: "quiet-hours" };
  if (ctx.lastShownDate === ctx.todayDate) return { show: false, variant, reason: "already-today" };
  return { show: true, variant, reason: "ok" };
}

// The localized notification body for a variant. `streakDays`/`dueCount` fill the
// interpolated copy; both variants fall back gracefully when the count is absent.
export function reminderCopy(
  variant: ReminderVariant,
  vars: { streakDays?: number; dueCount?: number },
  lang: FromLang,
): { title: string; body: string } {
  const title = t("rem_title", lang);
  if (variant === "streak") {
    return { title, body: tf("rem_streak", { n: vars.streakDays ?? 0 }, lang) };
  }
  if (variant === "due") {
    return { title, body: tf("rem_due", { n: vars.dueCount ?? 0 }, lang) };
  }
  return { title, body: t("rem_generic", lang) };
}

// ---- local meta (last-shown date) — a tiny separate key, NOT ProgressState, so
// there is no schema churn (mirrors analytics' dilim.meta.v1 discipline). ----
const REM_KEY = "dilim.reminder.v1";

function readLastShown(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(REM_KEY);
  } catch {
    return null;
  }
}
function writeLastShown(date: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(REM_KEY, date);
  } catch {
    /* private mode / quota — reminders must never surface an error */
  }
}

// Current Notification.permission, or "unsupported" off-browser / where the API is
// absent (iOS Safari PWAs historically). Never throws.
export function notificationPermission(): NotificationPermission | "unsupported" {
  try {
    if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

function localToday(now: Date): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

// State the caller passes so the module stays free of ProgressState/domain imports
// (keeps the dependency graph flat and the fn easy to test).
export interface ReminderState {
  fromLang: FromLang;
  streakAtRisk: boolean;
  streakDays: number;
  wordsDue: number;
}

// Fire a local reminder NOW if every rule allows it. Best-effort + silent: returns
// the decision (so a caller/test can assert), records the shown date on success,
// and swallows any Notification constructor error. No-op off-browser.
export function showReminderNow(state: ReminderState, now: Date = new Date()): ReminderDecision {
  const permission = notificationPermission();
  const todayDate = localToday(now);
  const decision = decideReminder({
    now,
    permission,
    lastShownDate: readLastShown(),
    todayDate,
    streakAtRisk: state.streakAtRisk,
    wordsDue: state.wordsDue,
  });
  if (!decision.show) return decision;
  try {
    const { title, body } = reminderCopy(decision.variant, { streakDays: state.streakDays, dueCount: state.wordsDue }, state.fromLang);
    // eslint-disable-next-line no-new
    new Notification(title, { body, tag: "dilim-daily", icon: `${import.meta.env.BASE_URL}pwa-192x192.png` });
    writeLastShown(todayDate);
    track({ name: "notification_shown", variant: decision.variant });
  } catch {
    /* Notification constructor unsupported/blocked — degrade silently */
  }
  return decision;
}

// Best-effort in-session scheduling: while a tab stays open, arm a timer to fire
// the (at most one) daily reminder at the next eligible slot. Because a closed PWA
// can't wake itself without a push server (out of scope), this only reaches users
// who leave a tab open; everyone else simply gets nothing (no error). The returned
// cleanup cancels the timer. `getState` is read at fire time so the variant/counts
// reflect the latest state, not the arm-time snapshot.
export function scheduleReminder(getState: () => ReminderState, now: Date = new Date()): () => void {
  if (notificationPermission() !== "granted") return () => {};
  // If we can fire immediately (past quiet hours, not yet shown today), do it now;
  // otherwise arm for the next 09:00 boundary. Either way, at most one per day.
  const fireNow = () => showReminderNow(getState());
  const decision = showReminderNow(getState(), now);
  if (decision.show) return () => {};
  // Only worth arming a timer when the sole blocker is quiet hours (a new eligible
  // slot opens later today/tomorrow at 09:00). Other reasons won't change by timer.
  if (decision.reason !== "quiet-hours") return () => {};
  const next = new Date(now);
  if (now.getHours() >= QUIET_START_HOUR) next.setDate(next.getDate() + 1); // past 22:00 → tomorrow 09:00
  next.setHours(QUIET_END_HOUR, 0, 30, 0); // 09:00:30 local, just inside the window
  const delay = Math.max(0, next.getTime() - now.getTime());
  // Guard against setTimeout's 32-bit ms ceiling (~24.8 days); our delay is always
  // < 24h so this is just belt-and-suspenders.
  if (delay > 2 ** 31 - 1) return () => {};
  const id = setTimeout(fireNow, delay);
  return () => clearTimeout(id);
}
