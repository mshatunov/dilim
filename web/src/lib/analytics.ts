// analytics.ts: anonymous usage counters, kept in our own database (usage_daily).
//
// A send is one POST with a coarse event NAME from a fixed set; the server adds 1 to
// that name for the day. No user, device id, time of day or text is ever sent.
//   - Without the cloud keys everything here is a no-op: no storage, no network.
//   - The Settings toggle (default on) is checked before every send.
//   - Offline events wait in a small capped queue; errors never reach the UI.
// Returning learners are counted without an id: this device remembers its first and
// last day in `dilim.meta.v1` and sends `app_open_d1`, `app_open_d7`, `active_day`.
import { RPC, rpcRequest, type RpcTarget } from "./rpc";

// ---- Event schema — a discriminated union so call sites can't pass free strings ----
export type AnalyticsEvent =
  | { name: "app_open"; cohortDay: number }
  | { name: "active_day" } // first open of the day on this device: daily active learners
  | { name: "onboarding_complete"; lang: "en" | "ru"; goal: number }
  | { name: "lesson_complete"; unitIndex: number; firstEver: boolean; perfect: boolean }
  | { name: "lesson_failed"; reason: "hearts" }
  | { name: "practice_complete" }
  | { name: "unit_review_complete" }
  | { name: "oo_hearts_choice"; choice: "practice" | "gems" | "wait" }
  | { name: "freeze_bought" }
  | { name: "streak_milestone"; days: number }
  | { name: "streak_lost"; length: number }
  | { name: "install_pwa" }
  | { name: "notification_optin"; granted: boolean }
  // WF09 — a local daily reminder actually fired, tagged by which copy variant was
  // chosen (streak-at-risk > words-due > generic). Anonymous: the variant is a
  // fixed enum, no counts/PII. Lets the human read which nudge shows most.
  | { name: "notification_shown"; variant: "streak" | "due" | "generic" }
  | { name: "share_card"; kind: string }
  | { name: "feedback_open" }
  | { name: "words_screen_open" }
  // WF09 — retention v2 economy. Anonymous coarse counters only.
  | { name: "quest_claimed"; kind: string } // a daily quest reward was banked (by kind)
  | { name: "quests_all_done" } // all three of a day's quests were completed
  | { name: "streak_repaired"; days: number } // a broken streak was repaired (bucketed length)
  // Reserved for WF06 (placement). Declared so the union is stable across WFs; no
  // call sites here fire them yet.
  | { name: "placement_start" }
  | { name: "placement_complete"; level: number };

// Map a typed event to its counter name. Payload enums fold into the suffix. The
// database accepts only [a-z0-9_].
export function eventPath(e: AnalyticsEvent): string {
  switch (e.name) {
    case "app_open":
      // `_d1` on the first day, `_d7` on the seventh.
      return e.cohortDay === 1 ? "app_open_d1" : e.cohortDay === 7 ? "app_open_d7" : "app_open";
    case "onboarding_complete":
      return `onboarding_complete_${e.lang}_g${e.goal}`;
    case "lesson_complete":
      // firstEver drives the activation metric; perfect is a quality signal.
      return e.firstEver
        ? "lesson_complete_first"
        : e.perfect
          ? "lesson_complete_perfect"
          : `lesson_complete_u${e.unitIndex + 1}`;
    case "lesson_failed":
      return "lesson_failed_hearts";
    case "oo_hearts_choice":
      return `oo_hearts_${e.choice}`;
    case "streak_milestone":
      return `streak_milestone_${e.days}`;
    case "streak_lost":
      // Bucketed length so the name-space stays small and no raw count leaks.
      return `streak_lost_${e.length >= 30 ? "30plus" : e.length >= 7 ? "7plus" : "lt7"}`;
    case "notification_optin":
      return e.granted ? "notification_granted" : "notification_denied";
    case "notification_shown":
      return `notification_shown_${e.variant}`;
    case "share_card":
      return `share_card_${e.kind}`;
    case "quest_claimed":
      return `quest_claimed_${e.kind}`;
    case "streak_repaired":
      // Bucketed length so the name-space stays small and no raw count leaks.
      return `streak_repaired_${e.days >= 30 ? "30plus" : e.days >= 7 ? "7plus" : "lt7"}`;
    case "placement_complete":
      return `placement_complete_l${e.level}`;
    default:
      // practice_complete, unit_review_complete, freeze_bought, install_pwa,
      // feedback_open, words_screen_open, quests_all_done, placement_start — the
      // name IS the path.
      return e.name;
  }
}

// ---- Local meta store (cohort + opt-out + offline queue) ----
const META_KEY = "dilim.meta.v1";
const QUEUE_CAP = 50; // hard cap on buffered events (privacy + storage hygiene)

interface Meta {
  firstOpenDate?: string; // YYYY-MM-DD, local — for cohortDay (D1/D7)
  lastOpenDate?: string; // YYYY-MM-DD, local — for active_day
  optOut?: boolean; // user turned telemetry OFF (default ON when absent)
  queue?: string[]; // offline buffer of event paths pending a flush
}

// Injectable seam so tests exercise every branch without a real environment.
export interface Deps {
  target: RpcTarget | undefined; // undefined ⇒ disabled
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  fetch: ((url: string, init?: RequestInit) => unknown) | null;
  isOnline: () => boolean;
  today: () => string; // YYYY-MM-DD (local)
}

function defaultToday(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function browserDeps(): Deps {
  const hasWindow = typeof window !== "undefined";
  return {
    target: RPC,
    storage: hasWindow && typeof localStorage !== "undefined" ? localStorage : null,
    fetch: hasWindow && typeof fetch === "function" ? fetch : null,
    isOnline: () => (hasWindow && typeof navigator !== "undefined" ? navigator.onLine : true),
    today: defaultToday,
  };
}

let deps: Deps = browserDeps();

/** Test seam: override the environment. Returns a restore fn. */
export function __setDeps(next: Partial<Deps>): () => void {
  const prev = deps;
  deps = { ...deps, ...next };
  return () => {
    deps = prev;
  };
}

function readMeta(): Meta {
  if (!deps.storage) return {};
  try {
    const raw = deps.storage.getItem(META_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Meta) : {};
  } catch {
    return {};
  }
}

function writeMeta(m: Meta): void {
  if (!deps.storage) return;
  try {
    deps.storage.setItem(META_KEY, JSON.stringify(m));
  } catch {
    /* private mode / quota — telemetry must never surface an error */
  }
}

// ---- opt-out (default ON) ----
/** True when the user has NOT opted out (telemetry allowed). Default ON. */
export function isTelemetryEnabled(): boolean {
  return readMeta().optOut !== true;
}
/** Persist the opt-out choice; `on=false` disables all future sends. */
export function setTelemetryEnabled(on: boolean): void {
  const m = readMeta();
  m.optOut = !on;
  writeMeta(m);
}

// ---- cohort (D1/D7 without a backend) ----
// Days since first open (1-based: the very first open is day 1). Records the
// first-open date on first call. Local-only; never sent as a raw date.
export function cohortDay(): number {
  const m = readMeta();
  const today = deps.today();
  if (!m.firstOpenDate) {
    m.firstOpenDate = today;
    writeMeta(m);
    return 1;
  }
  return daysBetween(m.firstOpenDate, today) + 1;
}

function daysBetween(a: string, b: string): number {
  const d = Math.round((Date.parse(b + "T00:00Z") - Date.parse(a + "T00:00Z")) / 86400000);
  return Number.isFinite(d) && d >= 0 ? d : 0;
}

// Counts this device once per local day.
export function trackActiveDay(): void {
  if (!deps.target || !isTelemetryEnabled()) return;
  const m = readMeta();
  const today = deps.today();
  if (m.lastOpenDate === today) return;
  m.lastOpenDate = today;
  writeMeta(m);
  track({ name: "active_day" });
}

// ---- send + offline queue ----
// Fire-and-forget. A send that never reached the server goes back to the queue.
function send(target: RpcTarget, path: string): void {
  const requeue = () => enqueue(path);
  try {
    const { fetch } = deps; // called bare: as a method of deps the browser refuses it
    if (!fetch) return;
    void Promise.resolve(fetch(...rpcRequest(target, "track_event", { p_event: path }))).catch(requeue);
  } catch {
    requeue();
  }
}

function enqueue(path: string): void {
  const m = readMeta();
  const q = m.queue ?? [];
  q.push(path);
  // Drop the OLDEST beyond the cap so the buffer can't grow unbounded.
  m.queue = q.slice(-QUEUE_CAP);
  writeMeta(m);
}

/** Sends the queued events. Called on boot and when the network returns. */
export function flushQueue(): void {
  if (!deps.target || !deps.storage) return;
  const allowed = isTelemetryEnabled();
  if (allowed && !deps.isOnline()) return;
  const m = readMeta();
  const queue = m.queue ?? [];
  if (queue.length === 0) return;
  m.queue = []; // failed sends queue themselves again
  writeMeta(m);
  if (allowed) for (const path of queue) send(deps.target, path);
}

/** Records one product event. Never throws. */
export function track(event: AnalyticsEvent): void {
  if (!deps.target) return;
  try {
    if (!isTelemetryEnabled()) return;
    const path = eventPath(event);
    if (deps.isOnline()) send(deps.target, path);
    else enqueue(path);
  } catch {
    /* telemetry must never break the app */
  }
}

/** Boot hook: flushes now and whenever the network returns. Returns a cleanup fn. */
export function initAnalytics(): () => void {
  if (!deps.target || typeof window === "undefined") return () => {};
  const onOnline = () => flushQueue();
  window.addEventListener("online", onOnline);
  flushQueue();
  return () => window.removeEventListener("online", onOnline);
}
