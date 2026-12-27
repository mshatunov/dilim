import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { disableNativeReminder, enableNativeReminder, isNative, nativeReminderOn, nativeShare, reminderPlan, syncNativeReminder } from "./native";
import { haptic } from "../components/effects";
import { clearProgress, saveProgress } from "../store/storage";
import { freshState } from "../domain/progress";

const base = { fromLang: "en" as const, streakAtRisk: false, streakDays: 0, wordsDue: 0, practicedToday: false };
const post = vi.fn();
type W = { webkit?: unknown };

beforeEach(() => {
  post.mockReset().mockResolvedValue(true);
  localStorage.clear();
  (window as unknown as W).webkit = { messageHandlers: { dilim: { postMessage: post } } };
});
afterEach(() => {
  delete (window as unknown as W).webkit;
});

describe("native bridge", () => {
  it("is off on the web: nothing is posted or claimed", async () => {
    delete (window as unknown as W).webkit;
    expect(isNative()).toBe(false);
    expect(await nativeShare(new Blob(["x"]), "t")).toBe(false);
    expect(await enableNativeReminder()).toBe(false);
    expect(nativeReminderOn()).toBe(false);
  });

  it("routes haptics to the shell", () => {
    haptic(20);
    expect(post).toHaveBeenCalledWith({ type: "haptic", ms: 20 });
  });

  it("mirrors progress, and erases the mirror on reset", () => {
    saveProgress(freshState());
    expect(post).toHaveBeenLastCalledWith({ type: "persist", json: expect.stringContaining("schemaVersion") });
    clearProgress();
    expect(post).toHaveBeenLastCalledWith({ type: "persist", json: null });
  });

  it("schedules only after permission, and stops when disabled", async () => {
    syncNativeReminder(base);
    expect(post).not.toHaveBeenCalled();
    expect(await enableNativeReminder()).toBe(true);
    syncNativeReminder(base);
    expect(post).toHaveBeenLastCalledWith(expect.objectContaining({ type: "notifySchedule", hour: 19 }));
    disableNativeReminder();
    expect(nativeReminderOn()).toBe(false);
    expect(post).toHaveBeenLastCalledWith({ type: "notifyCancel" });
  });

  it("stays off when permission is denied or the shell fails", async () => {
    post.mockResolvedValue(false);
    expect(await enableNativeReminder()).toBe(false);
    post.mockRejectedValue(new Error("boom"));
    expect(await enableNativeReminder()).toBe(false);
    expect(nativeReminderOn()).toBe(false);
  });
});

describe("reminderPlan", () => {
  it("uses streak copy for the next reminder only", () => {
    const p = reminderPlan({ ...base, streakAtRisk: true, streakDays: 4 });
    expect(p.first).toContain("4");
    expect(p.rest).not.toContain("4");
    expect(p.skipToday).toBe(false);
  });
  it("skips today once practiced", () => {
    const p = reminderPlan({ ...base, wordsDue: 9, practicedToday: true });
    expect(p.skipToday).toBe(true);
    expect(p.first).toBe(p.rest);
  });
});
