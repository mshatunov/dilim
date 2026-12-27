import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  passTeachStep,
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

  // Bail out of the lesson (Escape -> confirm) — we've proven keyboard play.
  page.once("dialog", (d) => d.accept()); // accept the quit confirm()
  await pressInLesson(page, "Escape");

  // Back on Home, focus is restored to the (sr-only, tabIndex=-1) h1 — a11y
  // requirement: after a route change from a lesson, focus lands on the heading.
  const home = page.locator("main h1");
  await expect(home).toBeFocused();
});
