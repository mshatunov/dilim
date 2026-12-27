// The default build has no cloud keys: no account UI anywhere.
import { bootApp, expect, seedProgress, seedState, test } from "./helpers";

test("no sign-in on the first screen", async ({ page }) => {
  await seedProgress(page, null);
  await bootApp(page);
  await expect(page.getByRole("button", { name: /Start|Начать/ }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /sign in|войти/i })).toHaveCount(0);
});

test("no account card in Profile", async ({ page }) => {
  await seedProgress(page, seedState());
  await bootApp(page);
  await page.getByRole("tab", { name: "Profile" }).click();
  await expect(page.getByRole("heading", { name: "Your progress" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Account" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Google/ })).toHaveCount(0);
});
