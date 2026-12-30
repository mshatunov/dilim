import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ExerciseView } from "../components/ExerciseView";
import { checkAnswer } from "../domain/grade";
import { i18n } from "../domain/i18n";
import type { Exercise } from "../domain/types";

const speakEx = {
  id: "s1", type: "speak", instruction: "Say it", lexemes: ["salam"], prompt: "Salam", audio: "Salam", accepted: ["salam"], display: "Salam",
} as Exercise;
const listenEx = {
  id: "l1", type: "listen_choose", instruction: "Tap what you hear", lexemes: ["salam"], audio: "Salam",
  choices: ["Salam", "Xeyr"], correct: "Salam", gloss: "Hello",
} as Exercise;

// A browser that accepts the request and never answers.
class SilentRecognition {
  start() {}
  stop() {}
}

describe("exercises that need a voice or sound", () => {
  beforeEach(() => {
    i18n.lang = "en";
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("speaking can be skipped even while the browser never answers", () => {
    vi.useFakeTimers();
    vi.stubGlobal("SpeechRecognition", SilentRecognition);
    const onChange = vi.fn();
    render(<ExerciseView ex={speakEx} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /tap/i }));
    expect(screen.getByText(/listening/i)).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(8000));
    expect(screen.queryByText(/listening/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Can't speak now" }));
    const [answer, ready] = onChange.mock.calls.at(-1)!;
    expect(ready).toBe(true);
    expect(checkAnswer(speakEx, answer)).toBe(true);
  });

  it("inside a lesson a skip moves on and is not graded as a right answer", () => {
    const onChange = vi.fn();
    const onSkip = vi.fn();
    render(<ExerciseView ex={speakEx} phase="input" onChange={onChange} onSkip={onSkip} />);
    fireEvent.click(screen.getByRole("button", { name: "Can't speak now" }));
    expect(onSkip).toHaveBeenCalledOnce();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a blocked microphone is explained, not silent", () => {
    class Blocked {
      onerror?: (e: { error: string }) => void;
      start() {
        this.onerror?.({ error: "not-allowed" });
      }
      stop() {}
    }
    vi.stubGlobal("SpeechRecognition", Blocked);
    render(<ExerciseView ex={speakEx} phase="input" onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /tap/i }));
    expect(screen.getByText(/no access to the microphone/i)).toBeInTheDocument();
  });

  it("without sound a listening task asks for the translation", () => {
    // jsdom has no speechSynthesis, which is the "no sound" case.
    render(<ExerciseView ex={listenEx} phase="input" onChange={() => {}} />);
    expect(screen.getByText("Hello")).toBeInTheDocument();
    expect(screen.getByText("Choose the translation")).toBeInTheDocument();
  });
});
