// Wide screens: the bottom bar becomes a left column (index.css, WF10). Also the
// per-tab scroll reset, which matters at every width.
import { expect, seedProgress, seedState, test, bootApp } from "./helpers";

test.describe("desktop layout", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("navigation is a column on the left and does not cover the content", async ({ page }) => {
    await seedProgress(page, seedState());
    await bootApp(page);
    const nav = (await page.getByRole("tablist").boundingBox())!;
    const frame = (await page.locator(".app-frame").boundingBox())!;
    expect(nav.x).toBe(0);
    expect(nav.height).toBeGreaterThan(700);
    expect(frame.x).toBeGreaterThanOrEqual(nav.x + nav.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test("Down moves along the column", async ({ page }) => {
    await seedProgress(page, seedState());
    await bootApp(page);
    const tabs = page.getByRole("tab");
    await tabs.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(tabs.nth(1)).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  });
});

test("each tab opens at its top", async ({ page }) => {
  await seedProgress(page, seedState());
  await bootApp(page);
  const tabs = page.getByRole("tab");
  await tabs.nth(3).click();
  await expect(page.locator("main h1")).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 3000));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(1000);
  await tabs.nth(1).click();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
});
