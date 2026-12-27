import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { LessonPlayer } from "../components/LessonPlayer";
import { AppProvider } from "../store/AppStore";
import { AUTO_ADVANCE_MS } from "../lib/choice";
import type { Exercise, Lesson } from "../domain/types";

const mc = (id: string, prompt: string, correct: string, wrong: string): Exercise => ({
  id, type: "multiple_choice", instruction: "?", lexemes: [prompt], prompt, audio: null, choices: [correct, wrong], correct,
});
const lesson: Lesson = {
  id: "t-l1", unitId: "", index: 0, title: "T", kind: "vocab", estimatedMinutes: 1, newWords: [],
  exercises: [mc("a", "Salam", "Hello", "Bye"), mc("b", "Su", "Water", "Tea"), mc("c", "Nar", "Pomegranate", "Apple")],
};

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

it("one tap submits; a right answer moves on by itself, a wrong one waits", () => {
  render(<AppProvider><LessonPlayer lesson={lesson} onExit={() => {}} onComplete={() => {}} /></AppProvider>);
  expect(screen.queryByRole("button", { name: /^check$/i })).toBeNull();
  fireEvent.click(screen.getByText("Hello"));
  expect(screen.getByRole("button", { name: /continue/i })).toBeInTheDocument();
  act(() => void vi.advanceTimersByTime(AUTO_ADVANCE_MS));
  expect(screen.getByText("Su")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Tea"));
  act(() => void vi.advanceTimersByTime(AUTO_ADVANCE_MS * 5));
  expect(screen.getByText("Su")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /continue/i }));
  expect(screen.getByText("Nar")).toBeInTheDocument();
});
