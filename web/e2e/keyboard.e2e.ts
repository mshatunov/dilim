import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  passTeachStep,
  answerChoiceWrong,
  pressInLesson,
  unit1,
} from "./helpers";

// Scenario: a keyboard-only learner can play choice exercises with 1–4 (select)
// and Enter (check / continue), with no pointer. We drive the run purely by keys.
test("keyboard-only: 1-4 selects, Enter checks + continues through choice exercises", async ({
  page,
}) => {
  const lesson = unit1.lessons[0]; // opens with 4 select_image then multiple_choice
  await seedProgress(page, withCompletedLesson(lesson.id));
  await bootApp(page);

  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await passTeachStep(page);

  // Play the first four choice exercises entirely by keyboard.
  const choiceExercises = lesson.exercises
    .filter((e) => e.type === "select_image" || e.type === "multiple_choice" || e.type === "listen_choose")
    .slice(0, 4);

  for (const ex of choiceExercises) {
    // Index of the correct choice -> the 1-based number key to press.
    let correctIdx: number;
    if (ex.type === "select_image") {
      correctIdx = ex.choices.findIndex((c) => c.id === ex.correctId);
    } else {
      correctIdx = ex.choices.findIndex((c) => c === ex.correct);
    }
    expect(correctIdx).toBeGreaterThanOrEqual(0);
    expect(correctIdx).toBeLessThan(4); // 1–4 only covers the first four choices

    await pressInLesson(page, String(correctIdx + 1)); // picks and submits
    await expect(
      page.locator('[role="status"]').filter({ hasText: /Correct!|Верно!/ }),
    ).toBeVisible();
    await pressInLesson(page, "Enter"); // continue
  }

  // Leave the lesson: it is saved, so there is no confirm.
  await pressInLesson(page, "Escape");

  // Back on Home, focus is restored to the (sr-only, tabIndex=-1) h1 — a11y
  // requirement: after a route change from a lesson, focus lands on the heading.
  const home = page.locator("main h1");
  await expect(home).toBeFocused();
});

const openLesson = async (page: import("@playwright/test").Page) => {
  await seedProgress(page, withCompletedLesson(unit1.lessons[0].id));
  await bootApp(page);
  await page.getByRole("button", { name: new RegExp(unit1.lessons[0].title) }).first().click();
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", /^Question 1 /);
};

test("Enter presses the focused control: an option, the tips, the cross", async ({ page }) => {
  await openLesson(page);
  await page.getByRole("button", { name: "Tips" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.locator(".q-enter .grid button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^(Correct!|Answer:)$/)).toBeVisible();
  await page.keyboard.press("Enter"); // focus is back in the lesson
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", /^Question 2 /);

  await page.getByRole("button", { name: "Quit lesson" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main h1")).toBeFocused();
});

test("after a wrong answer with the mouse, Enter goes on", async ({ page }) => {
  await openLesson(page);
  await answerChoiceWrong(page, unit1.lessons[0].exercises[0]);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuetext", /^Question 2 /);
});

test("letters typed into an answer are not shortcuts", async ({ page }) => {
  const lesson = unit1.lessons.find((l) => l.exercises.some((e) => e.type === "type_answer"))!;
  const at = lesson.exercises.findIndex((e) => e.type === "type_answer");
  await seedProgress(page, withCompletedLesson(lesson.id));
  await page.addInitScript((save) => localStorage.setItem("dilim.lesson.v1", save), JSON.stringify({
    lessonId: lesson.id, lang: "en", baseIds: lesson.exercises.map((e) => e.id).join(), items: lesson.exercises, idx: at,
    mistakeCount: 0, mistakes: [], tally: [], requeued: [], heartSafe: false, at: Date.now(),
  }));
  await bootApp(page);
  await page.getByRole("textbox").click();
  await page.keyboard.type("r?1");
  await expect(page.getByRole("textbox")).toHaveValue("r?1");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
