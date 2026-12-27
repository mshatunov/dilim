import { test, expect, seedProgress, bootApp, seedState, readProgress } from "./helpers";

// Scenario: toggling Dark mode in Profile persists across a full reload — the
// `.dark` class stays on <html> and the theme choice survives in storage.
test("dark mode toggle persists across reload", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true, theme: "light" }));
  await bootApp(page);

  const html = page.locator("html");
  await expect(html).not.toHaveClass(/(^|\s)dark(\s|$)/);

  // Profile -> Appearance -> Dark. (The 🌙 glyph is aria-hidden, so the button's
  // accessible name is just the label text.)
  await page.getByRole("tab", { name: /Profile|Профиль/ }).click();
  await page.getByRole("button", { name: /^(Dark|Тёмная)$/ }).click();

  await expect(html).toHaveClass(/(^|\s)dark(\s|$)/);
  expect((await readProgress(page))?.theme).toBe("dark");

  // Reload -> dark persists (applied from stored theme before/at first paint).
  await page.reload();
  await page.waitForLoadState("domcontentloaded");
  await expect(page.locator("html")).toHaveClass(/(^|\s)dark(\s|$)/);
  expect((await readProgress(page))?.theme).toBe("dark");
});
