import { beforeEach, describe, expect, it } from "vitest";
import { loadProgress, parseContent, parseProgress, readStored, resetState, saveProgress } from "./storage";
import { toContent } from "../domain/cloudState";
import { freshState } from "../domain/progress";
import type { CloudLink, ProgressState } from "../domain/types";

beforeEach(() => localStorage.clear());

const linked = (): ProgressState => {
  const s = freshState();
  s.onboarded = true;
  s.cloud = { userId: "u1", revision: 3, base: toContent(s) };
  return s;
};

describe("parseProgress", () => {
  it("rejects what a stored blob would reject", () => {
    for (const bad of [null, 1, "x", { completedLessons: 3 }, { lexemeStrength: null }]) {
      expect(parseProgress(bad)).toBeNull();
    }
  });

  it("migrates an old value", () => {
    expect(parseProgress({ schemaVersion: 1, completedLessons: { a: 1 } })).toMatchObject({
      schemaVersion: 6,
      fromLang: "en",
      completedLessons: { a: 1 },
    });
  });

  it("keeps a valid account link through save and load", () => {
    const s = linked();
    s.cloud!.pending = [{ id: "p", sent: toContent(s), from: toContent(s) }];
    saveProgress(s);
    expect(loadProgress().cloud).toEqual(s.cloud);
    expect(readStored()!.cloud).toEqual(s.cloud);
  });

  it("drops a malformed account link and keeps the progress", () => {
    const good = linked().cloud!;
    const bad: unknown[] = [
      "x",
      {},
      { ...good, userId: 5 },
      { ...good, revision: -1 },
      { ...good, revision: 1.5 },
      { ...good, base: undefined },
      { ...good, base: {} },
    ];
    for (const cloud of bad) {
      const s = parseProgress({ ...linked(), cloud });
      expect(s?.onboarded).toBe(true);
      expect(s).not.toHaveProperty("cloud");
    }
  });

  it("drops only the malformed pending entries", () => {
    const s = linked();
    const ok = { id: "ok", sent: toContent(s), from: toContent(s) };
    s.cloud = { ...s.cloud!, pending: [{ id: "no" }, ok] } as CloudLink;
    expect(parseProgress(s)!.cloud!.pending).toEqual([ok]);
  });
});

describe("parseContent", () => {
  it("does not backfill a half-empty value into a reset-looking one", () => {
    expect(parseContent({})).toBeNull();
    expect(parseContent({ schemaVersion: 6 })).toBeNull();
    expect(parseContent([])).toBeNull();
  });

  it("strips the link, device fields and upload metadata without touching the input", () => {
    const input = { ...linked(), pushes: ["a"] };
    const copy = structuredClone(input);
    const out = parseContent(input)!;
    for (const k of ["cloud", "tz", "theme", "settings", "hearts", "fromLang", "tutorialSeen", "pushes"]) {
      expect(out).not.toHaveProperty(k);
    }
    expect(input).toEqual(copy);
  });
});

describe("resetState", () => {
  it("keeps the account link while signed in", () => {
    const s = linked();
    s.gems = 1;
    const reset = resetState(s, true);
    expect(reset.cloud).toEqual(s.cloud);
    expect(reset.onboarded).toBe(false);
    expect(reset.gems).toBe(freshState().gems);
  });

  it("drops the account link when signed out", () => {
    expect(resetState(linked(), false)).not.toHaveProperty("cloud");
  });

  it("is a plain fresh state when not linked", () => {
    expect(resetState(freshState(), true)).not.toHaveProperty("cloud");
  });
});
