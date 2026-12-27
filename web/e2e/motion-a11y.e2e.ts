import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  seedState,
  unit1,
} from "./helpers";

// Scenario: under reduced motion the app snaps to final state (no running
// animations) and stays fully usable. We assert the media query is active, a
// known reduce-gated animation is neutralized, and navigation still works.
test("reduced motion: animations are snapped and the app stays usable", async ({ page }) => {
  await seedProgress(page, withCompletedLesson(unit1.lessons[0].id));
  await bootApp(page); // fixture default: reducedMotion = reduce

  // The reduce media query is genuinely active.
  expect(
    await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches),
  ).toBe(true);

  // The active lesson node normally bobs forever (anim-bob: infinite). Under
  // reduce, index.css caps iteration-count to 1 + ~0ms duration, so it is not a
  // perpetual animation. Assert the computed iteration count is 1 (snapped).
  const node = page.locator('button[aria-label*="Lesson 1"]').first();
  await expect(node).toBeVisible();
  const iter = await node.evaluate((el) => getComputedStyle(el).animationIterationCount);
  expect(iter).toBe("1");

  // Fully usable: tab navigation still routes.
  await page.getByRole("tab", { name: /Profile|Профиль/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Your progress|Ваш прогресс/ })).toBeVisible();
  await page.getByRole("tab", { name: /Learn|Учёба/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
});

// Scenario (contrast / spot-check): with motion NOT reduced, the same node DOES
// carry a live perpetual animation — proving the reduce path above genuinely
// disables motion rather than the animation never existing.
test.describe("motion enabled", () => {
  test.use({ motion: "no-preference" });

  test("without reduce, the active node animates (motion present)", async ({ page }) => {
    await seedProgress(page, seedState({ onboarded: true }));
    await bootApp(page);

    expect(
      await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches),
    ).toBe(false);

    const node = page.locator('button[aria-label*="Lesson 1"]').first();
    await expect(node).toBeVisible();
    const anim = await node.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { name: cs.animationName, iter: cs.animationIterationCount };
    });
    expect(anim.name).toBe("bob");
    expect(anim.iter).toBe("infinite");
  });
});
