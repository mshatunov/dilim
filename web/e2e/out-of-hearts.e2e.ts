import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  passTeachStep,
  answerChoiceWrong,
  clickContinue,
  readProgress,
  unit1,
} from "./helpers";

// Scenario: with hearts seeded to 1 (and NOT the heart-safe first-ever lesson), a
// single wrong answer empties hearts and surfaces the out-of-hearts decision
// SHEET with three options (practice-to-earn / gems / wait) — never a silent
// auto-fail — and no crown/XP is credited while the learner is stuck there.
test("out of hearts: decision sheet offers 3 options and credits nothing", async ({ page }) => {
  const lesson = unit1.lessons[0];
  const firstEx = lesson.exercises[0]; // select_image

  // Seed: first lesson already crowned (heartSafe OFF) + exactly 1 heart. Record
  // XP so we can prove it doesn't move.
  await seedProgress(
    page,
    withCompletedLesson(lesson.id, {
      // lastRefillTs≈now so heart regen (30 min/heart) doesn't top us back up to
      // max on boot — a lastRefillTs of 0 would refill to full and defeat the test.
      hearts: { current: 1, max: 5, lastRefillTs: Date.now() },
      xp: { total: 55, today: 0, todayDate: "2026-06-01" },
      gems: 10, // below the 120 refill cost, so that option is disabled (still shown)
    }),
  );
  await bootApp(page);

  const before = await readProgress(page);
  const crownsBefore = before?.completedLessons[lesson.id] ?? 0;
  const xpBefore = before?.xp.total ?? 0;

  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await passTeachStep(page);

  await answerChoiceWrong(page, firstEx);
  // The right answer is shown first; the sheet opens from the button below it.
  await clickContinue(page);

  // The out-of-hearts sheet (role=dialog) appears with its three choices.
  const sheet = page.getByRole("dialog", { name: /out of hearts|Жизни закончились/i });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Review and get all hearts back|Повторить и вернуть все жизни/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Refill with gems|Восполнить кристаллами/ })).toBeVisible();
  await expect(sheet.getByRole("button", { name: /Leave and wait|Выйти и подождать/ })).toBeVisible();

  // Gems option is disabled (10 < 120 cost) — the sheet degrades gracefully.
  await expect(sheet.getByRole("button", { name: /Refill with gems|Восполнить кристаллами/ })).toBeDisabled();

  // No progress credited: the lesson never completed, so crown count + XP are
  // exactly what we seeded (the miss only flushed SRS, never XP/crown/streak).
  const after = await readProgress(page);
  expect(after?.completedLessons[lesson.id] ?? 0).toBe(crownsBefore);
  expect(after?.xp.total ?? 0).toBe(xpBefore);
  expect(after?.hearts.current).toBe(0);

  // Waiting really leaves the lesson.
  await sheet.getByRole("button", { name: /Leave and wait|Выйти и подождать/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
});
