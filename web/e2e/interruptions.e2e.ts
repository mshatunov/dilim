import { test, expect, seedProgress, seedState, bootApp, course, unit1, answerChoiceWrong, passTeachStep, clickContinue } from "./helpers";
import { canonicalLexeme, type LexemeRecord } from "../src/domain/types";
import type { Page } from "@playwright/test";

// iOS drops a backgrounded app at any moment; a reload is the same event here. Nothing
// the learner has answered may be lost.
const lesson = unit1.lessons[0];
const question = (page: Page, a: number) => page.getByText(new RegExp(`^Question ${a} of \\d+$`));

function dueWords(): Record<string, LexemeRecord> {
  const out: Record<string, LexemeRecord> = {};
  for (const w of course.units[0].vocab.slice(0, 6)) {
    out[canonicalLexeme(w.lex ?? w.az)] = { ef: 2.5, interval: 1, reps: 1, due: "2026-01-02", lastReview: "2026-01-01", lapses: 0 };
  }
  return out;
}

async function answerAny(page: Page) {
  await page.locator(".q-enter .grid button, .q-enter .flex-col > button").first().click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

test("a review session goes on after a restart, and after leaving with the cross", async ({ page }) => {
  await seedProgress(page, seedState({ completedLessons: { [lesson.id]: 1 }, lexemeStrength: dueWords() }));
  await bootApp(page);
  await page.getByRole("tab", { name: /^Practice/ }).click();
  await page.getByRole("button", { name: /^Practice · / }).click();
  await expect(question(page, 1)).toBeVisible();
  await answerAny(page);
  await expect(page.getByRole("progressbar")).not.toHaveAttribute("aria-valuetext", /^Question 1 /);

  await page.reload();
  await expect(question(page, 2)).toBeVisible();

  await page.getByRole("button", { name: "Quit lesson" }).click(); // no "progress will be lost" dialog
  await page.getByRole("button", { name: /^Continue · 2\// }).click();
  await expect(question(page, 2)).toBeVisible();
});

test("a section test goes on after a restart; leaving it with the cross ends it", async ({ page }) => {
  await seedProgress(page, seedState({ completedLessons: { [lesson.id]: 1 } }));
  await bootApp(page);
  await page.getByRole("button", { name: /Test out of units/ }).first().click();
  await page.getByRole("button", { name: "I don't know" }).click();
  await clickContinue(page);
  await expect(question(page, 2)).toBeVisible();

  await page.reload();
  await expect(question(page, 2)).toBeVisible();

  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Quit checkpoint" }).click();
  await page.reload();
  await expect(page.getByRole("tab", { name: /^Learn/ })).toBeVisible();
  await expect(question(page, 2)).toHaveCount(0);
});

test("the placement test goes on after a restart", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: false }));
  await bootApp(page);
  await page.getByRole("button", { name: /Already know some/ }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "I don't know" }).click();
  await clickContinue(page);
  await expect(question(page, 2)).toBeVisible();
  await page.reload();
  await expect(question(page, 2)).toBeVisible();
});

test("the mistakes screen survives a restart and the lesson can be finished", async ({ page }) => {
  await seedProgress(page, seedState({ completedLessons: { [lesson.id]: 1 } }));
  // Stand on the last question: only the last answer matters here.
  const last = lesson.exercises.findLastIndex((e) => e.type === "multiple_choice");
  const ex = lesson.exercises[last];
  await page.addInitScript(({ save }) => {
    if (!localStorage.getItem("dilim.lesson.v1") && !localStorage.getItem("__once")) localStorage.setItem("dilim.lesson.v1", save);
    localStorage.setItem("__once", "1");
  }, { save: JSON.stringify({ lessonId: lesson.id, lang: "en", baseIds: lesson.exercises.map((e) => e.id).join(), items: lesson.exercises, idx: last, mistakeCount: 0, mistakes: [], tally: [], requeued: [ex.id], heartSafe: false, at: Date.now() }) });
  await bootApp(page);
  await answerChoiceWrong(page, ex);
  await clickContinue(page);
  await expect(page.getByRole("heading", { name: /Let's review/ })).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: /Let's review/ })).toBeVisible();
  await page.getByRole("button", { name: "Got it" }).click();
  await expect(page.getByRole("heading", { name: "Lesson complete!" })).toBeVisible();
});

test("out of hearts: 'leave and wait' is not undone by the next launch", async ({ page }) => {
  await seedProgress(page, seedState({ completedLessons: { [lesson.id]: 1 }, hearts: { current: 1, max: 5, lastRefillTs: Date.now() } }));
  await bootApp(page);
  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await passTeachStep(page);
  await answerChoiceWrong(page, lesson.exercises[0]);
  await clickContinue(page);
  const sheet = page.getByRole("dialog");
  for (let i = 0; i < 5; i++) await page.keyboard.press("Tab");
  expect(await sheet.evaluate((d) => d.contains(document.activeElement))).toBe(true); // Tab stays in the sheet
  await sheet.getByRole("button", { name: /Leave and wait/ }).click();
  await page.reload();
  await expect(page.getByText(/^CONTINUE · 2\//)).toBeVisible();
});
