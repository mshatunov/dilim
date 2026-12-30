import { expect, it } from "vitest";
import { checkAnswer } from "./grade";
import type { TypeAnswerExercise } from "./types";

const ask = (accepted: string, answerLang: "az" | "ru" = "az") =>
  ({ id: "t", type: "type_answer", direction: "en2az", instruction: "", lexemes: [], prompt: "", audio: null, answerLang, accepted: [accepted] }) as unknown as TypeAnswerExercise;

it("one letter off in a short word is another word, not a typo", () => {
  expect(checkAnswer(ask("mən"), "sən")).toBe(false); // I / you
  expect(checkAnswer(ask("мы", "ru"), "вы")).toBe(false);
});

it("a typo in a longer word and missing accents are still forgiven", () => {
  expect(checkAnswer(ask("sabah"), "sabqh")).toBe(true);
  expect(checkAnswer(ask("mən"), "men")).toBe(true);
});
