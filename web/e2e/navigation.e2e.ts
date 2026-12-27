import { test, expect, seedProgress, bootApp, seedState, unit1 } from "./helpers";

// Scenario: the Practice tab's empty state is a forward ROUTE (not a dead disabled
// pill) — with nothing due, its CTA sends the learner back to Home to learn first.
test("Practice empty state CTA routes back to Home", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true })); // no learned words -> nothing due
  await bootApp(page);

  await page.getByRole("tab", { name: /Practice|Практика/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Practice|Практика/ })).toBeVisible();

  // Empty-state forward CTA.
  const cta = page.getByRole("button", { name: /Learn your first words|Выучите первые слова/ });
  await expect(cta).toBeVisible();
  await cta.click();

  // Landed on Home (first unit header visible again).
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
});

// Scenario: the Words tab supports a search box + filter chips. Search narrows the
// list; a strength chip (Learning/Strong/Due) with no matching words empties it.
test("Words tab: search filters, and filter chips toggle", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true }));
  await bootApp(page);

  await page.getByRole("tab", { name: /Words|Слова/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Words|Слова/ })).toBeVisible();

  // A known unit-1 word is listed under "All".
  const salamRow = page.getByText("Salam", { exact: true }).first();
  await expect(salamRow).toBeVisible();

  // Search narrows to matches: typing an AZ word hides the others.
  const search = page.getByRole("searchbox");
  await search.fill("Xudahafiz");
  await expect(page.getByText("Xudahafiz", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Salam", { exact: true })).toHaveCount(0);
  await search.fill(""); // clear

  // Filter chip: "Strong" — a fresh learner has no strong words -> empty state.
  await page.getByRole("button", { name: /^(Strong|Усвоены)$/ }).click();
  await expect(page.getByRole("button", { name: /^(Strong|Усвоены)$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByText(/Nothing here yet|Здесь пока пусто/)).toBeVisible();

  // Back to "All" -> the list returns.
  await page.getByRole("button", { name: /^(All|Все)$/ }).click();
  await expect(page.getByText("Salam", { exact: true }).first()).toBeVisible();
});
