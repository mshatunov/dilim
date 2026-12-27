import { describe, it, expect } from "vitest";
import {
  decideReminder,
  inQuietHours,
  pickVariant,
  reminderCopy,
  QUIET_START_HOUR,
  QUIET_END_HOUR,
  type ReminderContext,
} from "./reminders";

// A local Date at a given hour today (minute 0). getHours() is local-time, which is
// exactly what the quiet-hours rule reads.
function at(hour: number): Date {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d;
}

const base: ReminderContext = {
  now: at(10), // 10:00 — outside quiet hours
  permission: "granted",
  lastShownDate: null,
  todayDate: "2026-06-15",
  streakAtRisk: false,
  wordsDue: 0,
};

describe("quiet hours (AC4: never 22:00–09:00)", () => {
  it("is quiet before 09:00 and at/after 22:00, awake in between", () => {
    expect(inQuietHours(at(8))).toBe(true); // before end
    expect(inQuietHours(at(QUIET_END_HOUR))).toBe(false); // 09:00 exactly — awake
    expect(inQuietHours(at(14))).toBe(false);
    expect(inQuietHours(at(21))).toBe(false);
    expect(inQuietHours(at(QUIET_START_HOUR))).toBe(true); // 22:00 exactly — quiet
    expect(inQuietHours(at(23))).toBe(true);
  });

  it("blocks a fire during quiet hours", () => {
    expect(decideReminder({ ...base, now: at(23) }).reason).toBe("quiet-hours");
    expect(decideReminder({ ...base, now: at(6) }).show).toBe(false);
  });
});

describe("permission gating (AC4: silent degrade)", () => {
  it("does not fire when unsupported or not granted", () => {
    expect(decideReminder({ ...base, permission: "unsupported" }).reason).toBe("unsupported");
    expect(decideReminder({ ...base, permission: "default" }).reason).toBe("not-granted");
    expect(decideReminder({ ...base, permission: "denied" }).show).toBe(false);
  });
});

describe("at most one per day (AC4)", () => {
  it("blocks a second fire on the same local day", () => {
    const d = decideReminder({ ...base, lastShownDate: "2026-06-15", todayDate: "2026-06-15" });
    expect(d.reason).toBe("already-today");
    expect(d.show).toBe(false);
  });
  it("allows a fire on a new day", () => {
    const d = decideReminder({ ...base, lastShownDate: "2026-06-14", todayDate: "2026-06-15" });
    expect(d.show).toBe(true);
    expect(d.reason).toBe("ok");
  });
});

describe("variant selection (streak > due > generic)", () => {
  it("prioritizes an at-risk streak", () => {
    expect(pickVariant({ streakAtRisk: true, wordsDue: 5 })).toBe("streak");
  });
  it("falls to due when no streak risk", () => {
    expect(pickVariant({ streakAtRisk: false, wordsDue: 5 })).toBe("due");
  });
  it("falls to generic when nothing pressing", () => {
    expect(pickVariant({ streakAtRisk: false, wordsDue: 0 })).toBe("generic");
  });
  it("the decision carries the chosen variant even when blocked", () => {
    const d = decideReminder({ ...base, permission: "denied", streakAtRisk: true });
    expect(d.variant).toBe("streak");
    expect(d.show).toBe(false);
  });
});

describe("localized copy (AC4: EN + RU)", () => {
  it("renders the streak variant in both languages with the count", () => {
    const en = reminderCopy("streak", { streakDays: 7 }, "en");
    expect(en.body).toContain("7");
    expect(en.title).toContain("Dilim");
    const ru = reminderCopy("streak", { streakDays: 7 }, "ru");
    expect(ru.body).toContain("7");
    expect(ru.body).not.toBe(en.body); // genuinely translated, not the EN fallback
  });
  it("renders the due variant with the due count", () => {
    expect(reminderCopy("due", { dueCount: 12 }, "en").body).toContain("12");
    expect(reminderCopy("due", { dueCount: 12 }, "ru").body).toContain("12");
  });
  it("renders the generic variant without a count", () => {
    expect(reminderCopy("generic", {}, "en").body.length).toBeGreaterThan(0);
    expect(reminderCopy("generic", {}, "ru").body.length).toBeGreaterThan(0);
  });
});
