import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ExerciseView } from "../components/ExerciseView";
import { LessonPlayer } from "../components/LessonPlayer";
import { BottomNav } from "../components/Chrome";
import { AppProvider } from "../store/AppStore";
import App from "../App";
import type { Lesson, MultipleChoiceExercise, SelectImageExercise } from "../domain/types";

beforeEach(() => localStorage.clear());

const mc: MultipleChoiceExercise = {
  id: "t-mc",
  type: "multiple_choice",
  instruction: "What does this mean?",
  lexemes: ["salam"],
  prompt: "Salam",
  audio: null,
  choices: ["Hello", "Goodbye", "Thank you"],
  correct: "Hello",
};

const si: SelectImageExercise = {
  id: "t-si",
  type: "select_image",
  instruction: "Which one is it?",
  lexemes: ["alma"],
  prompt: "apple",
  promptAz: "alma",
  audio: "alma",
  choices: [
    { id: "alma", emoji: "🍎", label: "alma" },
    { id: "su", emoji: "💧", label: "su" },
  ],
  correctId: "alma",
};

describe("ExerciseView", () => {
  it("multiple choice reports the chosen answer + readiness", () => {
    const onChange = vi.fn();
    render(<ExerciseView ex={mc} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByText("Hello"));
    expect(onChange).toHaveBeenCalledWith("Hello", true, true);
  });

  it("select-image reports the chosen choice id", () => {
    const onChange = vi.fn();
    render(<ExerciseView ex={si} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByText("alma"));
    expect(onChange).toHaveBeenCalledWith("alma", true, true);
  });

  it("match-pairs becomes ready only when every pair is matched", () => {
    const onChange = vi.fn();
    const ex = {
      id: "t-match",
      type: "match_pairs" as const,
      instruction: "Tap the matching pairs",
      lexemes: ["salam", "sağ ol"],
      pairs: [
        { id: "p0", az: "Salam", en: "Hello" },
        { id: "p1", az: "Sağ ol", en: "Thank you" },
      ],
    };
    render(<ExerciseView ex={ex} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByText("Salam"));
    fireEvent.click(screen.getByText("Hello"));
    // one pair done -> not ready yet
    expect(onChange).toHaveBeenLastCalledWith(["p0"], false, false);
    fireEvent.click(screen.getByText("Sağ ol"));
    fireEvent.click(screen.getByText("Thank you"));
    expect(onChange).toHaveBeenLastCalledWith(expect.arrayContaining(["p0", "p1"]), true, true);
  });
});

describe("App onboarding -> path", () => {
  it("renders onboarding, then the learning path after starting", async () => {
    render(<App />);
    expect(screen.getByText("Dilim")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Start learning"));
    // Home is lazy-loaded behind Suspense
    expect(await screen.findByText("UNIT 1")).toBeInTheDocument();
    expect(screen.getByText("Salamlaşma")).toBeInTheDocument();
  });

});

describe("LessonPlayer", () => {
  const lesson: Lesson = {
    id: "demo-l1",
    unitId: "demo",
    index: 0,
    title: "Demo",
    kind: "vocab",
    estimatedMinutes: 3,
    newWords: [],
    exercises: [
      { ...mc, id: "q1" },
      { ...mc, id: "q2", prompt: "Sağ ol", choices: ["Thank you", "Hello", "No"], correct: "Thank you", lexemes: ["sağ ol"] },
      { ...mc, id: "q3", prompt: "Xeyr", choices: ["No", "Yes", "Please"], correct: "No", lexemes: ["xeyr"] },
    ],
  };

  it("drives a lesson to completion, awarding XP", () => {
    const onComplete = vi.fn();
    render(
      <AppProvider>
        <LessonPlayer lesson={lesson} onExit={() => {}} onComplete={onComplete} />
      </AppProvider>,
    );
    for (let guard = 0; guard < 20 && !onComplete.mock.calls.length; guard++) {
      const cont = screen.queryByRole("button", { name: /continue/i }) as HTMLButtonElement | null;
      if (cont) {
        fireEvent.click(cont);
        continue;
      }
      // pick the correct answer for whichever question is showing
      const ex = lesson.exercises.find((e) => screen.queryByText((e as MultipleChoiceExercise).prompt));
      const correct = (ex as MultipleChoiceExercise).correct;
      fireEvent.click(screen.getByText(correct));
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    const [result, accuracy] = onComplete.mock.calls[0];
    expect(result.gained).toBeGreaterThan(0);
    expect(accuracy).toBe(100);
  });

  it("shows the 🔥 ×N combo from 2 correct in a row and resets it on a miss", () => {
    render(
      <AppProvider>
        <LessonPlayer lesson={lesson} onExit={() => {}} onComplete={vi.fn()} />
      </AppProvider>,
    );
    // q1 correct → combo 1: a lone correct is not a streak, no badge yet.
    fireEvent.click(screen.getByText("Hello"));
    expect(screen.queryByLabelText(/correct in a row/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    // q2 correct → combo 2: the "🔥 ×2" badge appears.
    fireEvent.click(screen.getByText("Thank you"));
    const combo = screen.getByLabelText(/correct in a row/i);
    expect(combo).toBeInTheDocument();
    expect(combo).toHaveTextContent("×2");
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    // q3 wrong → combo resets: the badge disappears.
    fireEvent.click(screen.getByText("Yes")); // wrong (correct is "No")
    expect(screen.queryByLabelText(/correct in a row/i)).not.toBeInTheDocument();
  });
});

describe("BottomNav a11y", () => {
  // BottomNav now reads useApp() (Practice due-count badge), so it must render
  // inside an AppProvider. With fresh state, due=0 → no badge, labels are bare.
  it("exposes a tablist with one selected tab and roving tabindex", () => {
    render(
      <AppProvider>
        <BottomNav active="home" onNav={vi.fn()} />
      </AppProvider>,
    );
    expect(screen.getByRole("tablist")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Learn/ })).toHaveAttribute("aria-selected", "true");
    const map = screen.getByRole("tab", { name: /Map/ });
    expect(map).toHaveAttribute("aria-selected", "false");
    expect(map).toHaveAttribute("tabindex", "-1");
  });
});

describe("LessonPlayer a11y & safety", () => {
  const oneExLesson = {
    id: "demo-q",
    unitId: "demo",
    index: 0,
    title: "Demo",
    kind: "vocab" as const,
    estimatedMinutes: 3,
    newWords: [],
    exercises: [{ ...mc, id: "q1" }],
  };

  it("practice confirms before quitting; cancel does not exit", () => {
    const onExit = vi.fn();
    const c = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <AppProvider>
        <LessonPlayer lesson={oneExLesson} isReview onExit={onExit} onComplete={vi.fn()} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByLabelText("Quit lesson"));
    expect(c).toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
    c.mockRestore();
  });

  it("a lesson is saved, so it closes without a question", () => {
    const onExit = vi.fn();
    const c = vi.spyOn(window, "confirm");
    render(
      <AppProvider>
        <LessonPlayer lesson={oneExLesson} onExit={onExit} onComplete={vi.fn()} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByLabelText("Quit lesson"));
    expect(c).not.toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledTimes(1);
    c.mockRestore();
  });

  it("quits practice when confirmed", () => {
    const onExit = vi.fn();
    const c = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <AppProvider>
        <LessonPlayer lesson={oneExLesson} isReview onExit={onExit} onComplete={vi.fn()} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByLabelText("Quit lesson"));
    expect(onExit).toHaveBeenCalledTimes(1);
    c.mockRestore();
  });

  it("exposes an accessible progressbar and a hearts live region", () => {
    render(
      <AppProvider>
        <LessonPlayer lesson={oneExLesson} onExit={vi.fn()} onComplete={vi.fn()} />
      </AppProvider>,
    );
    expect(screen.getByRole("progressbar", { name: /lesson progress/i })).toHaveAttribute("aria-valuenow");
    expect(screen.getByRole("status")).toHaveAttribute("aria-live", "polite");
  });

  it("throws when given no exercises", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      render(
        <AppProvider>
          <LessonPlayer lesson={{ ...oneExLesson, exercises: [] }} onExit={vi.fn()} onComplete={vi.fn()} />
        </AppProvider>,
      ),
    ).toThrow(/no exercises/i);
    spy.mockRestore();
  });
});

describe("Round 3 features", () => {
  const oneEx = {
    id: "demo-r3",
    unitId: "demo",
    index: 0,
    title: "Demo",
    kind: "vocab" as const,
    estimatedMinutes: 3,
    newWords: [],
    exercises: [{ ...mc, id: "q1" }], // choices ["Hello","Goodbye","Thank you"], correct "Hello"
  };

  it("re-queues a missed item, then shows the mistakes review and completes on 'Got it'", () => {
    const onComplete = vi.fn();
    render(
      <AppProvider>
        <LessonPlayer lesson={oneEx} onExit={vi.fn()} onComplete={onComplete} />
      </AppProvider>,
    );
    // Wrong answer: re-queue-missed (CONTRACT §1) inserts a fresh-id clone ~3
    // positions ahead (clamped to the end of a 1-item lesson). So after Continue
    // the learner first re-attempts the CLONE — MistakesReview does NOT appear yet.
    fireEvent.click(screen.getByText("Goodbye")); // wrong
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(screen.queryByText(/let's review/i)).not.toBeInTheDocument();
    // The clone is the same MC; answer it correctly this time.
    fireEvent.click(screen.getByText("Hello")); // correct on the re-queued clone
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    // Now the queue ends with a recorded first-try miss → the mistakes recap shows.
    expect(screen.getByText(/let's review/i)).toBeInTheDocument();
    expect(screen.getByText(/Correct: Hello/)).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /got it/i }));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("keyboard: '1' selects the first choice, Enter checks then continues to complete", () => {
    const onComplete = vi.fn();
    const { container } = render(
      <AppProvider>
        <LessonPlayer lesson={oneEx} onExit={vi.fn()} onComplete={onComplete} />
      </AppProvider>,
    );
    const el = container.querySelector('[tabindex="-1"]') as HTMLElement;
    fireEvent.keyDown(el, { key: "1" }); // selects "Hello" (correct)
    fireEvent.keyDown(el, { key: "Enter" }); // check -> correct
    fireEvent.keyDown(el, { key: "Enter" }); // continue -> finish
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][1]).toBe(100); // accuracy
  });

  it("awards the first_lesson badge on the complete payload", () => {
    const onComplete = vi.fn();
    render(
      <AppProvider>
        <LessonPlayer lesson={oneEx} onExit={vi.fn()} onComplete={onComplete} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByText("Hello"));
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    const unlocked = onComplete.mock.calls[0][2] as string[];
    expect(unlocked).toContain("first_lesson");
    expect(unlocked).toContain("lesson_ace"); // perfect
  });
});

describe("Round 4 a11y polish", () => {
  it("Home exposes a focusable level-1 heading", async () => {
    render(<App />);
    fireEvent.click(screen.getByText("Start learning"));
    const h1 = await screen.findByRole("heading", { level: 1, name: "Learn" });
    expect(h1).toHaveAttribute("tabindex", "-1");
  });

  it("HUD labels each counter for screen readers and hides decorative emoji", async () => {
    // Report-05 a11y fix: the HUD intentionally DROPPED the blanket
    // aria-live="polite" wrapper (it spammed SR users on every gem/heart tick) in
    // favor of a descriptive aria-label per counter, with the emoji aria-hidden.
    render(<App />);
    fireEvent.click(screen.getByText("Start learning"));
    await screen.findByRole("heading", { level: 1, name: "Learn" });
    // No row-level polite live region anymore.
    expect(document.querySelector('[aria-live="polite"]')).toBeNull();
    // Each counter is individually labeled (streak / gems / hearts / daily XP).
    expect(screen.getByLabelText(/Streak: \d+ days/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Gems: \d+/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Hearts: \d+/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Daily XP: \d+ of \d+/)).toBeInTheDocument();
    // Decorative emoji are hidden from the accessibility tree.
    const emoji = document.querySelector('header [aria-hidden]');
    expect(emoji).toBeTruthy();
  });

  it("BottomNav tabs carry explicit accessible names", () => {
    render(
      <AppProvider>
        <BottomNav active="home" onNav={vi.fn()} />
      </AppProvider>,
    );
    expect(screen.getByRole("tab", { name: "Learn" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Practice" })).toBeInTheDocument();
    // New 5th tab (CONTRACT §2): Words.
    expect(screen.getByRole("tab", { name: "Words" })).toBeInTheDocument();
  });
});
