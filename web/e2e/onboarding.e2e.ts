import {
  test,
  expect,
  seedProgress,
  bootApp,
  playLessonCorrectly,
  passTeachStep,
  withCompletedLesson,
  unit1,
  readProgress,
} from "./helpers";

// Scenario: onboarding -> first lesson complete (teach-step shows for new words,
// hearts safe on the first-ever lesson) -> XP/streak visible in the HUD.
// GENUINELY FROM ZERO (no seeded blob) to keep the cold path covered (WF02 §Decisions).
test("onboarding then first lesson: teach shows, hearts stay safe, HUD reflects XP", async ({
  page,
}) => {
  await seedProgress(page, null);
  await bootApp(page);

  // Onboarding screen.
  const startBtn = page.getByRole("button", { name: /Start learning|Начать обучение/ });
  await expect(startBtn).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Dilim" })).toBeVisible();
  await startBtn.click();

  // Home paints (first unit header). Start the first lesson.
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
  await page.getByRole("button", { name: new RegExp(unit1.lessons[0].title) }).first().click();

  // Teach step ("Meet these words") shows for a new-word lesson with no crown.
  await expect(page.getByRole("heading", { name: /Meet these words|Знакомство/ })).toBeVisible();

  // Play it correctly — hearts must not drop below full on the first-ever lesson
  // (heart-safe), so we never hit the out-of-hearts sheet even if a miss occurred.
  await playLessonCorrectly(page, unit1.lessons[0]);

  await expect(page.getByRole("heading", { name: /Lesson complete!|Урок пройден!/ })).toBeVisible();
  await page.getByRole("button", { name: /^(Continue|Продолжить)$/ }).click();

  // Persisted progress: one crown, XP earned, hearts still full (heart-safe), a
  // day-streak of 1.
  const prog = await readProgress(page);
  expect(prog?.completedLessons[unit1.lessons[0].id]).toBeGreaterThanOrEqual(1);
  expect(prog?.xp.total ?? 0).toBeGreaterThan(0);
  expect(prog?.hearts.current).toBe(prog?.hearts.max);
  expect(prog?.streak.current).toBe(1);

  // HUD shows the streak (🔥 1) after returning home.
  await expect(page.locator("header")).toContainText("1");
});

// Scenario: an already-onboarded learner boots straight to Home (no onboarding),
// and the teach-step is skipped on a lesson that already has a crown.
test("onboarded user resumes on Home; a crowned lesson skips the teach step", async ({ page }) => {
  const firstLesson = unit1.lessons[0];
  await seedProgress(page, withCompletedLesson(firstLesson.id));
  await bootApp(page);

  // No onboarding — Home is up (Learn h1 is sr-only but present; unit header shows).
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
  await expect(page.getByRole("button", { name: /Start learning|Начать обучение/ })).toHaveCount(0);

  // Re-enter the crowned first lesson: teach step must NOT appear.
  await page.getByRole("button", { name: new RegExp(firstLesson.title) }).first().click();
  await passTeachStep(page); // no-op here (returns fast)
  await expect(page.getByRole("heading", { name: /Meet these words|Знакомство/ })).toHaveCount(0);
  // The lesson runtime is up (a Check button is present in input phase).
  await expect(page.getByRole("progressbar")).toBeVisible();
});
