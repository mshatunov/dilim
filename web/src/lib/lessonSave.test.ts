import { beforeEach, describe, expect, it } from "vitest";
import { clearLesson, loadLesson, saveLesson, type LessonSave } from "./lessonSave";
import type { Exercise } from "../domain/types";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }] as unknown as Exercise[];
const save = (over: Partial<LessonSave<string>> = {}): LessonSave<string> => ({
  lessonId: "u1-l2", lang: "ru", baseIds: "a,b,c", items, idx: 2, mistakeCount: 1, mistakes: ["m"],
  tally: [["salam", { hits: 1, misses: 1 }]], requeued: ["a"], heartSafe: false, at: 1000, ...over,
});

describe("lessonSave", () => {
  beforeEach(() => localStorage.clear());
  it("resumes the same lesson", () => {
    saveLesson(save());
    expect(loadLesson("u1-l2", "ru", "a,b,c", 2000)).toEqual(save());
  });
  it("does not resume another lesson, language, content, an old save or a cleared one", () => {
    saveLesson(save());
    expect(loadLesson("u1-l3", "ru", "a,b,c", 2000)).toBeNull();
    expect(loadLesson("u1-l2", "en", "a,b,c", 2000)).toBeNull();
    expect(loadLesson("u1-l2", "ru", "a,b", 2000)).toBeNull();
    expect(loadLesson("u1-l2", "ru", "a,b,c", 1000 + 8 * 24 * 3600_000)).toBeNull();
    clearLesson();
    expect(loadLesson("u1-l2", "ru", "a,b,c", 2000)).toBeNull();
  });
  it("survives a corrupt entry", () => {
    localStorage.setItem("dilim.lesson.v1", "{oops");
    expect(loadLesson("u1-l2", "ru", "a,b,c")).toBeNull();
  });
});
