import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ExerciseView } from "../components/ExerciseView";
import { TipsPanel } from "../components/TipsPanel";
import type { Exercise, Unit } from "../domain/types";

describe("ExerciseView — word bank (translate)", () => {
  const ex = {
    id: "t-tr",
    type: "translate",
    instruction: "Translate to Azerbaijani",
    lexemes: ["salam"],
    direction: "en2az",
    prompt: "Hello",
    audio: null,
    answerLang: "az",
    wordBank: ["Salam", "Sağ", "ol"],
    accepted: ["salam"],
  } as Extract<Exercise, { type: "translate" }>;

  it("appends tiles in order and reports readiness", () => {
    const onChange = vi.fn();
    render(<ExerciseView ex={ex} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Salam" }));
    expect(onChange).toHaveBeenLastCalledWith(["Salam"], true);
  });

  it("removing a chosen tile updates the answer", () => {
    const onChange = vi.fn();
    render(<ExerciseView ex={ex} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Sağ" }));
    fireEvent.click(screen.getByRole("button", { name: "ol" }));
    expect(onChange).toHaveBeenLastCalledWith(["Sağ", "ol"], true);
    // click the first chosen tile (in the answer row) to remove it
    const chosen = screen.getAllByRole("button", { name: "Sağ" })[0];
    fireEvent.click(chosen);
    expect(onChange).toHaveBeenLastCalledWith(["ol"], true);
  });
});

describe("ExerciseView — arrange order", () => {
  const ex = {
    id: "t-ar",
    type: "arrange",
    instruction: "Build the sentence",
    lexemes: ["mən gedirəm"],
    prompt: "I am going",
    audio: "Mən gedirəm",
    tiles: ["Mən", "gedirəm", "su"],
    correctOrder: ["Mən", "gedirəm"],
    accepted: ["mən gedirəm"],
  } as Extract<Exercise, { type: "arrange" }>;

  it("preserves selection order in the reported answer", () => {
    const onChange = vi.fn();
    render(<ExerciseView ex={ex} phase="input" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Mən" }));
    fireEvent.click(screen.getByRole("button", { name: "gedirəm" }));
    expect(onChange).toHaveBeenLastCalledWith(["Mən", "gedirəm"], true);
  });
});

describe("ExerciseView — keyboard forced selection", () => {
  const ex = {
    id: "t-mc2",
    type: "multiple_choice",
    instruction: "What does this mean?",
    lexemes: ["salam"],
    prompt: "Salam",
    audio: null,
    choices: ["Hello", "Bye", "Please"],
    correct: "Hello",
  } as Extract<Exercise, { type: "multiple_choice" }>;

  it("a bumped forced nonce selects the Nth choice; mount does not auto-fire", () => {
    const onChange = vi.fn();
    // Mounting WITH a forced value must NOT auto-select — the keyboard effect is
    // armed to the mount nonce so it stays a no-op (fixes the phantom-auto-answer
    // bug where `forced` living above the remount boundary re-fired on every mount).
    const { rerender } = render(
      <ExerciseView ex={ex} phase="input" onChange={onChange} forced={{ i: 0, nonce: 1 }} />,
    );
    expect(onChange).not.toHaveBeenCalled();
    // A genuinely NEW nonce on the still-mounted component DOES select choice 0.
    rerender(<ExerciseView ex={ex} phase="input" onChange={onChange} forced={{ i: 0, nonce: 2 }} />);
    expect(onChange).toHaveBeenLastCalledWith("Hello", true, true);
    onChange.mockClear();
    // disabled phase ignores forced
    rerender(<ExerciseView ex={ex} phase="correct" onChange={onChange} forced={{ i: 1, nonce: 3 }} />);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("TipsPanel", () => {
  const unit = {
    id: "u1",
    index: 0,
    color: "green",
    title: "Salamlaşma",
    subtitle: "Greetings",
    icon: "👋",
    grammar: "No to-be verb in the present.",
    vocab: [{ az: "Salam", en: "Hello", emoji: "👋" }],
    phrases: [],
    lessons: [],
    wordCount: 1,
  } as unknown as Unit;

  it("renders nothing without a unit", () => {
    const { container } = render(<TipsPanel unit={undefined} onClose={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it("shows grammar + key words and closes via the close button", () => {
    const onClose = vi.fn();
    render(<TipsPanel unit={unit} onClose={onClose} />);
    expect(screen.getByText(/No to-be verb/)).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument(); // vocab chip gloss
    fireEvent.click(screen.getByLabelText("Close tips"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on overlay click but not on content click", () => {
    const onClose = vi.fn();
    render(<TipsPanel unit={unit} onClose={onClose} />);
    fireEvent.click(screen.getByRole("dialog")); // overlay
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    fireEvent.click(screen.getByText(/No to-be verb/)); // inner content
    expect(onClose).not.toHaveBeenCalled();
  });
});
