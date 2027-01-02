import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  track,
  trackActiveDay,
  flushQueue,
  eventPath,
  cohortDay,
  isTelemetryEnabled,
  setTelemetryEnabled,
  __setDeps,
  type AnalyticsEvent,
  type Deps,
} from "./analytics";

const TARGET = { url: "https://db.test", key: "pk" };

// A fresh in-memory Storage per test (never touches the real localStorage), plus a
// spyable fetch that records every URL and resolves — so NO network ever happens.
function makeStorage(): Pick<Storage, "getItem" | "setItem"> & { dump(): string | null } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, String(v)),
    dump: () => map.get("dilim.meta.v1") ?? null,
  };
}

function harness(over: Partial<Deps> = {}) {
  const storage = makeStorage();
  const fetch = vi.fn(() => Promise.resolve());
  const restore = __setDeps({
    target: TARGET,
    storage,
    fetch: fetch as unknown as Deps["fetch"],
    isOnline: () => true,
    today: () => "2026-07-02",
    ...over,
  });
  return { storage, fetch, restore };
}

let cleanup: (() => void) | null = null;
beforeEach(() => {
  cleanup = null;
});
afterEach(() => {
  cleanup?.();
  vi.restoreAllMocks();
});

describe("eventPath — coarse, PII-free event names", () => {
  it("maps app_open with cohort-day suffixes for D1/D7 segmentation", () => {
    expect(eventPath({ name: "app_open", cohortDay: 1 })).toBe("app_open_d1");
    expect(eventPath({ name: "app_open", cohortDay: 7 })).toBe("app_open_d7");
    expect(eventPath({ name: "app_open", cohortDay: 3 })).toBe("app_open");
    expect(eventPath({ name: "app_open", cohortDay: 42 })).toBe("app_open");
  });

  it("folds lesson_complete dimensions (first / perfect / unit) into the name", () => {
    expect(eventPath({ name: "lesson_complete", unitIndex: 0, firstEver: true, perfect: false })).toBe(
      "lesson_complete_first",
    );
    expect(eventPath({ name: "lesson_complete", unitIndex: 4, firstEver: false, perfect: true })).toBe(
      "lesson_complete_perfect",
    );
    expect(eventPath({ name: "lesson_complete", unitIndex: 4, firstEver: false, perfect: false })).toBe(
      "lesson_complete_u5",
    );
  });

  it("buckets streak_lost length so no raw count leaks", () => {
    expect(eventPath({ name: "streak_lost", length: 3 })).toBe("streak_lost_lt7");
    expect(eventPath({ name: "streak_lost", length: 9 })).toBe("streak_lost_7plus");
    expect(eventPath({ name: "streak_lost", length: 40 })).toBe("streak_lost_30plus");
  });

  it("maps the remaining enum'd events", () => {
    expect(eventPath({ name: "oo_hearts_choice", choice: "gems" })).toBe("oo_hearts_gems");
    expect(eventPath({ name: "notification_optin", granted: true })).toBe("notification_granted");
    expect(eventPath({ name: "notification_optin", granted: false })).toBe("notification_denied");
    expect(eventPath({ name: "share_card", kind: "streak" })).toBe("share_card_streak");
    expect(eventPath({ name: "onboarding_complete", lang: "ru", goal: 20 })).toBe("onboarding_complete_ru_g20");
    expect(eventPath({ name: "practice_complete" })).toBe("practice_complete");
    expect(eventPath({ name: "feedback_open" })).toBe("feedback_open");
    expect(eventPath({ name: "words_screen_open" })).toBe("words_screen_open");
  });

  it("only emits names the database accepts", () => {
    const samples: AnalyticsEvent[] = [
      { name: "app_open", cohortDay: 1 },
      { name: "lesson_complete", unitIndex: 0, firstEver: true, perfect: false },
      { name: "install_pwa" },
      { name: "freeze_bought" },
      { name: "streak_milestone", days: 7 },
    ];
    for (const e of samples) expect(eventPath(e)).toMatch(/^[a-z0-9_]{1,64}$/);
  });
});

describe("track — CI-safe no-op when env unset (AC1)", () => {
  it("does nothing (no fetch, no storage write) without the cloud keys", () => {
    const storage = makeStorage();
    const fetch = vi.fn(() => Promise.resolve());
    cleanup = __setDeps({
      target: undefined,
      storage,
      fetch: fetch as unknown as Deps["fetch"],
      isOnline: () => true,
      today: () => "2026-07-02",
    });
    track({ name: "app_open", cohortDay: 1 });
    track({ name: "lesson_complete", unitIndex: 0, firstEver: true, perfect: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.dump()).toBeNull(); // no meta writes at all
  });
});

describe("track — online sends immediately (AC2)", () => {
  it("posts only the event name", () => {
    const h = harness();
    cleanup = h.restore;
    track({ name: "lesson_complete", unitIndex: 2, firstEver: false, perfect: false });
    expect(h.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = h.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://db.test/rest/v1/rpc/track_event");
    expect(init).toMatchObject({ method: "POST", keepalive: true, body: '{"p_event":"lesson_complete_u3"}' });
  });

  it("calls fetch bare, as browsers require", () => {
    const fetch = vi.fn(function () { return Promise.resolve(); });
    const h = harness({ fetch });
    cleanup = h.restore;
    track({ name: "feedback_open" });
    expect(fetch.mock.contexts).toEqual([undefined]);
  });

  it("queues again when the request never reached the server", async () => {
    const h = harness({ fetch: () => Promise.reject(new Error("blocked")) });
    cleanup = h.restore;
    track({ name: "feedback_open" });
    await vi.waitFor(() => expect(JSON.parse(h.storage.dump() || "{}").queue).toEqual(["feedback_open"]));
  });

  it("counts a device once per day", () => {
    let today = "2026-07-02";
    const h = harness({ today: () => today });
    cleanup = h.restore;
    trackActiveDay();
    trackActiveDay();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    today = "2026-07-03";
    trackActiveDay();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it("does not queue when the send succeeds online", () => {
    const h = harness();
    cleanup = h.restore;
    track({ name: "feedback_open" });
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue ?? []).toEqual([]);
  });
});

describe("offline queue + flush (AC2)", () => {
  it("buffers events while offline and does not fetch", () => {
    const h = harness({ isOnline: () => false });
    cleanup = h.restore;
    track({ name: "app_open", cohortDay: 1 });
    track({ name: "practice_complete" });
    expect(h.fetch).not.toHaveBeenCalled();
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue).toEqual(["app_open_d1", "practice_complete"]);
  });

  it("flushes the buffer when back online, draining the queue", () => {
    let online = false;
    const h = harness({ isOnline: () => online });
    cleanup = h.restore;
    track({ name: "app_open", cohortDay: 1 });
    track({ name: "install_pwa" });
    expect(h.fetch).not.toHaveBeenCalled();

    online = true;
    flushQueue();
    expect(h.fetch).toHaveBeenCalledTimes(2);
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue).toEqual([]);
  });

  it("re-queues an event whose send throws (kept for the next flush)", () => {
    let online = false;
    const throwingFetch = vi.fn(() => {
      throw new Error("network down");
    });
    const h = harness({ isOnline: () => online, fetch: throwingFetch as unknown as Deps["fetch"] });
    cleanup = h.restore;
    track({ name: "freeze_bought" });
    online = true;
    flushQueue();
    expect(throwingFetch).toHaveBeenCalledTimes(1);
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue).toEqual(["freeze_bought"]); // still buffered
  });

  it("caps the buffer at 50, dropping the oldest", () => {
    const h = harness({ isOnline: () => false });
    cleanup = h.restore;
    for (let i = 0; i < 60; i++) track({ name: "lesson_complete", unitIndex: i, firstEver: false, perfect: false });
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue).toHaveLength(50);
    // The oldest (u1..u10) were dropped; the newest (u60) is retained.
    expect(meta.queue[0]).toBe("lesson_complete_u11");
    expect(meta.queue[49]).toBe("lesson_complete_u60");
  });
});

describe("opt-out is respected immediately + persisted (AC3)", () => {
  it("defaults to enabled (opt-out absent)", () => {
    const h = harness();
    cleanup = h.restore;
    expect(isTelemetryEnabled()).toBe(true);
  });

  it("kills all sends the moment opt-out is set, and persists it", () => {
    const h = harness();
    cleanup = h.restore;
    setTelemetryEnabled(false);
    expect(isTelemetryEnabled()).toBe(false);
    track({ name: "lesson_complete", unitIndex: 0, firstEver: true, perfect: true });
    expect(h.fetch).not.toHaveBeenCalled();
    // Persisted to the meta blob so it survives a reload.
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.optOut).toBe(true);
  });

  it("re-enabling resumes sends", () => {
    const h = harness();
    cleanup = h.restore;
    setTelemetryEnabled(false);
    setTelemetryEnabled(true);
    track({ name: "feedback_open" });
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it("flushQueue discards the buffer (sends nothing) when opted out", () => {
    let online = false;
    const h = harness({ isOnline: () => online });
    cleanup = h.restore;
    track({ name: "practice_complete" }); // queued while offline
    setTelemetryEnabled(false);
    online = true;
    flushQueue();
    expect(h.fetch).not.toHaveBeenCalled();
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.queue).toEqual([]); // discarded, not sent
  });
});

describe("cohortDay — local D1/D7 bookkeeping, no raw date sent", () => {
  it("returns 1 on the very first call and records the first-open date", () => {
    const h = harness({ today: () => "2026-07-02" });
    cleanup = h.restore;
    expect(cohortDay()).toBe(1);
    const meta = JSON.parse(h.storage.dump() || "{}");
    expect(meta.firstOpenDate).toBe("2026-07-02");
  });

  it("counts days since first open (1-based) on later days", () => {
    const storage = makeStorage();
    storage.setItem("dilim.meta.v1", JSON.stringify({ firstOpenDate: "2026-07-01" }));
    // day after → cohortDay 2; a week later → 7
    cleanup = __setDeps({ target: TARGET, storage, isOnline: () => true, today: () => "2026-07-02" });
    expect(cohortDay()).toBe(2);
    __setDeps({ today: () => "2026-07-07" });
    expect(cohortDay()).toBe(7);
  });
});
