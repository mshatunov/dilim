// analytics.ts — privacy-first, cookieless, PII-free product telemetry.
//
// Provider: GoatCounter (free, open-source, no cookies, no cross-site tracking).
// There is NO SDK dependency — a send is a single fire-and-forget GET to the
// GoatCounter `/count` pixel endpoint (`?p=<event>&e=true&t=<title>`), exactly the
// hand-rolled `fetch` the zero-dependency invariant requires.
//
// Design guarantees (see WF03 contract + GLOBAL-CONTRACT §3 privacy):
//   • The site code lives in env `VITE_GOATCOUNTER_SITE`. When it is UNSET
//     (dev / tests / a fork), analytics is a COMPLETE no-op: no queue writes, no
//     network, no errors. The app is fully functional with telemetry blocked.
//   • Cookieless + PII-free: we send only a coarse event NAME (a fixed enum) plus
//     GoatCounter's own server-side counting. No user text, no ids, no timestamps
//     of our own, no cross-site identifier. Payload dimensions are folded into the
//     event-name suffix (e.g. `lesson_complete_first`) because GoatCounter's free
//     tier segments by path/event-name, not by arbitrary payload fields.
//   • Opt-out: a Settings toggle ("Share anonymous usage stats", default ON) is
//     honoured before every send and persisted locally.
//   • Sends are fire-and-forget, offline-queued (small localStorage buffer, capped),
//     flushed on `online` / next boot, and swallow ALL errors — never block the UI.
//
// Cohort bookkeeping (D1/D7 without a backend): the FIRST-open date is stored in a
// tiny separate localStorage key `dilim.meta.v1` (NOT ProgressState) so there is no
// schema churn / migration risk — the opt-out flag and the offline queue share that
// key. `app_open` is sent with a cohort-day suffix (`_d1` / `_d7`) so GoatCounter can
// segment day-1 / day-7 returns as distinct event names.
//
// The module is written pure/injectable (an internal `Deps` seam for env, storage,
// fetch, navigator, clock) so `analytics.test.ts` drives every path with no network.

// ---- Event schema — a discriminated union so call sites can't pass free strings ----
export type AnalyticsEvent =
  | { name: "app_open"; cohortDay: number }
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

// Map a typed event to the coarse GoatCounter event-NAME (path). Payload enums fold
// into the suffix so the free tier can segment them. Names never start with "/"
// (GoatCounter rejects a leading slash on event paths) and carry no PII.
export function eventPath(e: AnalyticsEvent): string {
  switch (e.name) {
    case "app_open":
      // Cohort-day segmentation: plain on the first day, `_d1` on the day-after,
      // `_d7` on the seventh day — the retention proxy the KPI guide reads.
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
  optOut?: boolean; // user turned telemetry OFF (default ON when absent)
  queue?: string[]; // offline buffer of event paths pending a flush
}

// Injectable seam so tests exercise every branch without a real environment.
export interface Deps {
  site: string | undefined; // VITE_GOATCOUNTER_SITE (undefined ⇒ disabled)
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
    // import.meta.env is typed as string|undefined via vite/client; empty string
    // (a blank .env value) is treated as unset.
    site: (import.meta.env.VITE_GOATCOUNTER_SITE || undefined) as string | undefined,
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

// ---- send + offline queue ----
function pixelUrl(site: string, path: string): string {
  const base = `https://${encodeURIComponent(site)}.goatcounter.com/count`;
  const q = new URLSearchParams({ p: path, e: "true", t: "Dilim", rnd: String(Math.random()).slice(2, 10) });
  return `${base}?${q.toString()}`;
}

// Fire one path as a GoatCounter event. Fire-and-forget; `no-cors` + `keepalive`
// so it survives a navigation and never needs a readable response. All errors are
// swallowed — on any failure the caller re-queues.
function send(site: string, path: string): boolean {
  if (!deps.fetch) return false;
  try {
    const p = deps.fetch(pixelUrl(site, path), { mode: "no-cors", keepalive: true }) as
      | Promise<unknown>
      | undefined;
    // Swallow async rejections (offline / blocked) without an unhandled rejection.
    if (p && typeof (p as Promise<unknown>).then === "function") {
      (p as Promise<unknown>).then(undefined, () => {});
    }
    return true;
  } catch {
    return false;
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

/**
 * Flush any queued events. Called on boot and on the `online` event. Safe to call
 * anytime: no-op when disabled/offline/empty. Drains best-effort; anything that
 * fails to fire stays queued for the next attempt.
 */
export function flushQueue(): void {
  const site = deps.site;
  if (!site || !deps.storage) return;
  if (!isTelemetryEnabled()) {
    // Opted out after queuing — discard the buffer, send nothing.
    const m = readMeta();
    if (m.queue?.length) {
      m.queue = [];
      writeMeta(m);
    }
    return;
  }
  if (!deps.isOnline()) return;
  const m = readMeta();
  const q = m.queue ?? [];
  if (q.length === 0) return;
  const remaining: string[] = [];
  for (const path of q) {
    if (!send(site, path)) remaining.push(path);
  }
  m.queue = remaining;
  writeMeta(m);
}

/**
 * Record one product event. The ONLY public entry point for call sites.
 *   • env unset → total no-op (no storage, no network);
 *   • opted out → no-op;
 *   • offline → buffered (capped) for a later flush;
 *   • online → fired immediately (fire-and-forget), buffered if the send throws.
 * Never throws.
 */
export function track(event: AnalyticsEvent): void {
  const site = deps.site;
  if (!site) return; // disabled: complete no-op
  try {
    if (!isTelemetryEnabled()) return;
    const path = eventPath(event);
    if (!deps.isOnline()) {
      enqueue(path);
      return;
    }
    if (!send(site, path)) enqueue(path);
  } catch {
    /* telemetry must never break the app */
  }
}

/**
 * Boot hook: register the `online` listener that flushes the buffer, then flush
 * once (covers events queued in a prior offline session). Idempotent-friendly —
 * returns a cleanup fn. No-op when disabled or outside a browser.
 */
export function initAnalytics(): () => void {
  if (!deps.site || typeof window === "undefined") return () => {};
  const onOnline = () => flushQueue();
  window.addEventListener("online", onOnline);
  flushQueue();
  return () => window.removeEventListener("online", onOnline);
}
