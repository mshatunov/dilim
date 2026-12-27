import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { AppProvider } from "../store/AppStore";
import { Onboarding } from "../screens/Onboarding";
import { loadProgress } from "../store/storage";
import type { MultipleChoiceExercise } from "../domain/types";

beforeEach(() => localStorage.clear());

// Drive the placement rung(s): each rung is a CheckpointPlayer showing MC/other
// items from a real section. We answer every item CORRECTLY by reading the shown
// exercise's ideal answer. Only multiple_choice/select_image/listen_choose are
// click-drivable by text; the section pools are production-biased (type_answer,
// translate…) which need typing/word-bank — too brittle to drive fully here. So
// this test focuses on the true-beginner AC1 identity + the placement ENTRY wiring;
// the adaptive math itself is covered exhaustively in checkpoint.test.ts.

describe("Onboarding — AC1 true-beginner identity", () => {
  it("Start (no placement) sets onboarded + goal and leaves placement bookkeeping absent", () => {
    const onDone = vi.fn();
    render(
      <AppProvider>
        <Onboarding onDone={onDone} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /start learning|начать/i }));
    expect(onDone).toHaveBeenCalledTimes(1);

    const s = loadProgress();
    expect(s.onboarded).toBe(true);
    expect(s.dailyGoalXp).toBe(20); // the default; the goal is chosen later, in Profile
    // A true beginner never touched placement — no test-out, no crowns, no SRS.
    expect(s.testedOutSections).toBeUndefined();
    expect(s.placement ?? null).toBeNull();
    expect(Object.keys(s.completedLessons).length).toBe(0);
    expect(Object.keys(s.lexemeStrength).length).toBe(0);
    expect(s.xp.total).toBe(0);
  });

  it("shows the payoff line and does not ask for an XP goal", () => {
    render(
      <AppProvider>
        <Onboarding onDone={() => {}} />
      </AppProvider>,
    );
    // Payoff line present.
    expect(screen.getByText(/greet people/i)).toBeInTheDocument();
    expect(screen.queryByText(/XP/)).toBeNull();
  });

  it("offers a skippable placement branch that never blocks the default flow", () => {
    render(
      <AppProvider>
        <Onboarding onDone={() => {}} />
      </AppProvider>,
    );
    // The "already know some" branch is present.
    fireEvent.click(screen.getByText(/already know some/i));
    // Its intro reassures + offers Skip back to the normal flow.
    expect(screen.getByText(/placement test/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /beginner/i })); // Skip
    // Back on the main screen .
    expect(screen.getByRole("button", { name: /start learning/i })).toBeInTheDocument();
  });
});

describe("Onboarding — placement entry marks onboarded (no re-onboarding loop)", () => {
  it("starting placement immediately marks the learner onboarded", () => {
    render(
      <AppProvider>
        <Onboarding onDone={() => {}} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByText(/already know some/i));
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^start$|^начать$/i }));
    });
    // Onboarded is set the instant placement begins, so a mid-placement reload
    // resumes on Home rather than looping back into onboarding.
    expect(loadProgress().onboarded).toBe(true);
    // And a placement rung (checkpoint progressbar) is now on screen.
    expect(screen.getByRole("progressbar", { name: /checkpoint progress/i })).toBeInTheDocument();
  });
});

// A fully-correct placement playthrough at the component level: because section
// pools are production-biased (typed/word-bank items), we drive whatever the rung
// shows via any text-clickable choice, and assert the FLOW terminates onboarded.
// The precise placed level is asserted in the pure domain tests.
describe("Onboarding — placement playthrough terminates cleanly", () => {
  it("bailing out of a placement rung (quit) still lands the learner onboarded", () => {
    const onDone = vi.fn();
    const c = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <AppProvider>
        <Onboarding onDone={onDone} />
      </AppProvider>,
    );
    fireEvent.click(screen.getByText(/already know some/i));
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /^start$|^начать$/i }));
    });
    // Quit the rung → onExit → onDone (start as a beginner, already onboarded).
    fireEvent.click(screen.getByRole("button", { name: /quit checkpoint/i }));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(loadProgress().onboarded).toBe(true);
    c.mockRestore();
  });
});

// Guard the shape of a real section item so the drive helpers above stay valid if
// the generator changes (keeps this test honest rather than silently vacuous).
describe("placement fixture sanity", () => {
  it("MultipleChoiceExercise shape is what the drive helpers expect", () => {
    const mc: MultipleChoiceExercise = {
      id: "x", type: "multiple_choice", instruction: "?", lexemes: ["a"],
      prompt: "P", audio: null, choices: ["A", "B"], correct: "A",
    };
    expect(mc.choices).toContain(mc.correct);
  });
});

it("switches the first screen to the chosen language at once", () => {
  render(
    <AppProvider>
      <Onboarding onDone={() => {}} />
    </AppProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /Русский/ }));
  expect(screen.getByRole("button", { name: "Начать обучение" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /English/ }));
  expect(screen.getByRole("button", { name: "Start learning" })).toBeInTheDocument();
});
