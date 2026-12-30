import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  passTeachStep,
  answerChoiceWrong,
  questionTotal,
  unit1,
} from "./helpers";

// Scenario: a wrong answer turns the chosen tile red, the live region announces
// the correct answer, and a re-queued clone appears later in the SAME lesson.
//
// Seed a state where the first lesson already has a crown, so heartSafe is OFF
// (a brand-new learner's first-ever lesson never loses hearts) and the miss
// exercises the real red-tile + heart-loss + re-queue path.
test("wrong answer: tile goes red, verdict announced, item re-queued", async ({ page }) => {
  const lesson = unit1.lessons[0]; // u1-l1: first exercise is select_image
  const firstEx = lesson.exercises[0];
  expect(firstEx.type).toBe("select_image");

  await seedProgress(page, withCompletedLesson(lesson.id, { hearts: { current: 5, max: 5, lastRefillTs: 0 } }));
  await bootApp(page);

  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await passTeachStep(page);

  const totalBefore = await questionTotal(page);
  expect(totalBefore).toBe(lesson.exercises.length);

  // Click a WRONG choice: it is submitted at once.
  const wrongLabel = await answerChoiceWrong(page, firstEx);

  // Live region (role="status") announces the reveal; the correct answer text
  // shows in the wrong-verdict banner.
  const status = page.locator('[role="status"]').filter({ hasText: /Answer:|Ответ:/ });
  await expect(status).toBeVisible();

  // The wrong tile carries the danger border (red). Compare against the page's
  // OWN resolved --danger token so this survives palette re-tuning + dark mode.
  const dangerRGB = await page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--danger)";
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  const wrongTile = page.getByRole("button", { name: new RegExp(`^${escapeReSpec(wrongLabel)}$`) }).first();
  await expect(wrongTile).toHaveCSS("border-top-color", dangerRGB);

  // Continue: the repeat is queued, and the visible total does not jump.
  await page.getByRole("button", { name: /^(Continue|Продолжить)$/ }).click();
  const totalAfter = await questionTotal(page);
  expect(totalAfter).toBe(totalBefore);
  const queued = await page.evaluate(() => JSON.parse(localStorage.getItem("dilim.lesson.v1")!).items.length);
  expect(queued).toBe(totalBefore + 1);
});

// local — anchor a literal for a name regex (helpers keeps its copy private).
function escapeReSpec(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
