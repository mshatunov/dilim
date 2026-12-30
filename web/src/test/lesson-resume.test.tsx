import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "../App";
import { getCourse } from "../domain/content";
import { freshState } from "../domain/progress";

const lesson = getCourse("en").units[0].lessons[0];
const first = lesson.exercises[0];
if (first.type !== "select_image") throw new Error("the first question is expected to be a picture choice");
const label = (ok: boolean) => first.choices.find((c) => (c.id === first.correctId) === ok)!.label;
const total = lesson.exercises.length;

beforeEach(() => {
  localStorage.clear();
  window.scrollTo = vi.fn() as never;
  localStorage.setItem("dilim.progress.v1", JSON.stringify({ ...freshState(), onboarded: true }));
});

async function openFirstQuestion() {
  const view = render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`${lesson.title}$`), hidden: false }).catch(() => screen.getAllByRole("button", { name: new RegExp(lesson.title) })[0]));
  fireEvent.click(await screen.findByRole("button", { name: /got it/i }));
  await screen.findByText(`Question 1 of ${total}`);
  return view;
}

it("an answered first question is not asked again after the app closes", async () => {
  const view = await openFirstQuestion();
  fireEvent.click(screen.getByText(label(true)));
  view.unmount(); // closed before the next question opened
  render(<App />);
  expect(await screen.findByText(`Question 2 of ${total}`)).toBeInTheDocument();
});

it("a miss is kept too, and the visible total does not grow", async () => {
  const view = await openFirstQuestion();
  fireEvent.click(screen.getByText(label(false)));
  expect(screen.getByText(`Question 1 of ${total}`)).toBeInTheDocument();
  view.unmount();
  render(<App />);
  expect(await screen.findByText(`Question 2 of ${total}`)).toBeInTheDocument();
  expect(JSON.parse(localStorage.getItem("dilim.lesson.v1")!).mistakeCount).toBe(1);
});

it("after leaving with the cross, Home offers to continue from the same place", async () => {
  const view = await openFirstQuestion();
  fireEvent.click(screen.getByText(label(true)));
  fireEvent.click(screen.getByLabelText("Quit lesson"));
  expect(await screen.findByText(`CONTINUE · 2/${total}`)).toBeInTheDocument();
  view.unmount();
  render(<App />); // left on purpose: Home, not the lesson
  await waitFor(() => expect(screen.getByText(`CONTINUE · 2/${total}`)).toBeInTheDocument());
});
