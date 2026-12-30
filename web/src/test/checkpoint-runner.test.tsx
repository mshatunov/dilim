import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CheckpointPlayer } from "../components/CheckpointPlayer";
import type { MultipleChoiceExercise, Exercise } from "../domain/types";

// A small pool of unambiguous multiple-choice items (easy to drive by clicking the
// choice text). 5 items → a ≥80% pass needs 4 correct.
const items: Exercise[] = [
  { id: "c1", type: "multiple_choice", instruction: "?", lexemes: ["salam"], prompt: "Salam", audio: null, choices: ["Hello", "Goodbye", "Thanks"], correct: "Hello" },
  { id: "c2", type: "multiple_choice", instruction: "?", lexemes: ["sağ ol"], prompt: "Sağ ol", audio: null, choices: ["Thank you", "Hello", "No"], correct: "Thank you" },
  { id: "c3", type: "multiple_choice", instruction: "?", lexemes: ["xeyr"], prompt: "Xeyr", audio: null, choices: ["No", "Yes", "Please"], correct: "No" },
  { id: "c4", type: "multiple_choice", instruction: "?", lexemes: ["bəli"], prompt: "Bəli", audio: null, choices: ["Yes", "No", "Maybe"], correct: "Yes" },
  { id: "c5", type: "multiple_choice", instruction: "?", lexemes: ["su"], prompt: "Su", audio: null, choices: ["Water", "Bread", "Tea"], correct: "Water" },
];

const promptOf = (e: Exercise) => (e as MultipleChoiceExercise).prompt;
const correctOf = (e: Exercise) => (e as MultipleChoiceExercise).correct;

// Answer the currently-shown item with a chosen strategy, then advance.
function step(pick: (ex: MultipleChoiceExercise) => string) {
  const cont = screen.queryByRole("button", { name: /continue|try again|back to the path/i }) as HTMLButtonElement | null;
  if (cont) {
    fireEvent.click(cont);
    return;
  }
  const ex = items.find((e) => screen.queryByText(promptOf(e))) as MultipleChoiceExercise | undefined;
  if (!ex) return;
  fireEvent.click(screen.getByText(pick(ex)));
}

describe("CheckpointPlayer — assessment runner", () => {
  it("has NO hearts HUD (an assessment never costs hearts)", () => {
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={0} onExit={() => {}} onDone={() => {}} />);
    // The lesson hearts live region ("N hearts left") must not exist here.
    expect(screen.queryByLabelText(/hearts left/i)).not.toBeInTheDocument();
    // Instead the assessment shows a checkpoint progressbar.
    expect(screen.getByRole("progressbar", { name: /checkpoint progress/i })).toBeInTheDocument();
  });

  it("all-correct → passes and calls onDone(true, total, total)", () => {
    const onDone = vi.fn();
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={1} onExit={() => {}} onDone={onDone} />);
    // Walk every item correctly, then through the pass result screen.
    for (let guard = 0; guard < 40 && !onDone.mock.calls.length; guard++) {
      step((ex) => correctOf(ex));
    }
    expect(onDone).toHaveBeenCalledTimes(1);
    const [passed, correct, total] = onDone.mock.calls[0];
    expect(passed).toBe(true);
    expect(correct).toBe(items.length);
    expect(total).toBe(items.length);
  });

  it("shows the pass result screen on a passing run before onDone", () => {
    const onDone = vi.fn();
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={0} onExit={() => {}} onDone={onDone} />);
    // Answer all 5 correctly (but do NOT click the final result button yet).
    for (let guard = 0; guard < 30; guard++) {
      if (screen.queryByText(/checkpoint passed/i)) break;
      const cont = screen.queryByRole("button", { name: /continue/i }) as HTMLButtonElement | null;
      if (cont) { fireEvent.click(cont); continue; }
      const ex = items.find((e) => screen.queryByText(promptOf(e))) as MultipleChoiceExercise | undefined;
      if (!ex) break;
      fireEvent.click(screen.getByText(correctOf(ex)));
    }
    expect(screen.getByText(/checkpoint passed/i)).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled(); // only fires when the learner taps continue
  });

  it("mostly-wrong → fails and calls onDone(false) with a kind retry (no lockout)", () => {
    const onDone = vi.fn();
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={0} onExit={() => {}} onDone={onDone} />);
    // Answer everything WRONG (pick the first non-correct choice).
    for (let guard = 0; guard < 40 && !onDone.mock.calls.length; guard++) {
      step((ex) => ex.choices.find((c) => c !== ex.correct) ?? ex.correct);
    }
    expect(onDone).toHaveBeenCalledTimes(1);
    const [passed] = onDone.mock.calls[0];
    expect(passed).toBe(false);
  });

  it("placement variant skips the internal result screen (adaptive/silent)", () => {
    const onDone = vi.fn();
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={0} variant="placement" onExit={() => {}} onDone={onDone} />);
    for (let guard = 0; guard < 40 && !onDone.mock.calls.length; guard++) {
      // In placement there is never a result screen — just answer straight through.
      const ex = items.find((e) => screen.queryByText(promptOf(e))) as MultipleChoiceExercise | undefined;
      if (!ex) break;
      fireEvent.click(screen.getByText(correctOf(ex)));
      const cont = screen.queryByRole("button", { name: /continue/i }) as HTMLButtonElement | null;
      if (cont) fireEvent.click(cont);
    }
    // No "checkpoint passed" celebration ever rendered in placement mode.
    expect(screen.queryByText(/checkpoint passed/i)).not.toBeInTheDocument();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone.mock.calls[0][0]).toBe(true); // passed
  });

  it("confirms before quitting; cancel does not exit", () => {
    const onExit = vi.fn();
    const c = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<CheckpointPlayer seed="test" items={items} sectionIdx={0} onExit={onExit} onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /quit checkpoint/i }));
    expect(c).toHaveBeenCalled();
    expect(onExit).not.toHaveBeenCalled();
    c.mockRestore();
  });

  it("throws when given no items (guarded like LessonPlayer)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<CheckpointPlayer seed="test" items={[]} sectionIdx={0} onExit={() => {}} onDone={() => {}} />)).toThrow(/no items/i);
    spy.mockRestore();
  });
});
