import { test, expect, seedProgress, bootApp, unit1 } from "./helpers";

// Scenario: a Russian-locale visitor (navigator.languages starts with ru) is
// auto-detected as an RU learner — onboarding renders in Russian and the glosses
// resolve to RU. Starts FROM ZERO so freshState()'s detectFromLang() runs live.
test.use({ locale: "ru-RU" });

test("ru-RU locale auto-selects Russian glosses at onboarding", async ({ page }) => {
  await seedProgress(page, null); // no stored blob -> detectFromLang() decides
  await bootApp(page);

  // Onboarding UI is in Russian.
  await expect(page.getByRole("button", { name: "Начать обучение" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Dilim" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Уже немного знаете/ })).toBeVisible();

  // The language toggle shows Russian as the active choice.
  await expect(page.getByRole("button", { name: /Русский/ })).toHaveAttribute("aria-pressed", "true");
  // Live gloss preview resolves in Russian: alma → яблоко.
  await expect(page.getByText("яблоко")).toBeVisible();

  // Persisted state recorded fromLang = ru.
  const fromLang = await page.evaluate(() => {
    const raw = localStorage.getItem("dilim.progress.v1");
    return raw ? JSON.parse(raw).fromLang : null;
  });
  expect(fromLang).toBe("ru");
});

// Scenario: once into the course, a Russian learner sees Russian glosses inside a
// lesson's teach step (word meanings shown in RU, not EN).
test("ru locale shows Russian gloss inside a lesson", async ({ page }) => {
  await seedProgress(page, null);
  await bootApp(page);
  await page.getByRole("button", { name: "Начать обучение" }).click();

  // Home in Russian: the unit header + active-node START pill are localized.
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
  await expect(page.getByText("СТАРТ").first()).toBeVisible();
  await page.getByRole("button", { name: /Salamlaşma/ }).first().click();

  // Teach step header is Russian, and a known RU gloss ("Привет" for Salam) shows.
  await expect(page.getByRole("heading", { name: /Знакомство со словами/ })).toBeVisible();
  await expect(page.getByText("Привет", { exact: true }).first()).toBeVisible();
});
