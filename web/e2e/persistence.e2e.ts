import {
  test,
  expect,
  seedProgress,
  seedRawProgress,
  bootApp,
  playLessonCorrectly,
  seedState,
  unit1,
  readProgress,
} from "./helpers";
import { freshState } from "../src/domain/progress";

// Scenario: finishing a lesson persists across a full page reload — crown +
// day-streak survive, and the learner lands back on Home (no re-onboarding).
test("progress persists across reload: crown + streak retained", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true }));
  await bootApp(page);

  const lesson = unit1.lessons[0];
  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await playLessonCorrectly(page, lesson);
  await expect(page.getByRole("heading", { name: /Lesson complete!|Урок пройден!/ })).toBeVisible();
  await page.getByRole("button", { name: /^(Continue|Продолжить)$/ }).click();

  const beforeReload = await readProgress(page);
  expect(beforeReload?.completedLessons[lesson.id]).toBeGreaterThanOrEqual(1);
  expect(beforeReload?.streak.current).toBe(1);

  // Full reload — the SW-controlled bundle rehydrates from localStorage.
  await page.reload();
  await page.waitForLoadState("domcontentloaded");

  // Still onboarded (Home), and the persisted blob is intact.
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
  await expect(page.getByRole("button", { name: /Start learning|Начать обучение/ })).toHaveCount(0);
  const afterReload = await readProgress(page);
  expect(afterReload?.completedLessons[lesson.id]).toBe(beforeReload?.completedLessons[lesson.id]);
  expect(afterReload?.streak.current).toBe(1);
  expect(afterReload?.xp.total).toBe(beforeReload?.xp.total);
});

// Scenario: a corrupt localStorage blob must not crash the app — it boots FRESH
// (onboarding) rather than throwing. (There is no corrupt-LOAD banner; the
// role="alert" bar is a SAVE-failure surface, covered separately below.)
test("corrupt progress blob boots fresh without crashing", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await seedRawProgress(page, "{ this is not valid json ]]]");
  await bootApp(page, { waitForController: false });

  // Fresh boot → onboarding screen renders, no uncaught error, and the bad blob
  // was replaced by a valid fresh one on first save.
  await expect(page.getByRole("button", { name: /Start learning|Начать обучение/ })).toBeVisible();
  expect(errors, `uncaught page errors: ${errors.join("\n")}`).toHaveLength(0);
  const healed = await readProgress(page);
  // The bad blob was replaced by a valid fresh one — assert against the CURRENT
  // freshState schema (not a hardcoded number, which went stale when WF06 bumped
  // it 4→5), so this can't drift on the next migration.
  expect(healed?.schemaVersion).toBe(freshState().schemaVersion);
  expect(healed?.onboarded).toBe(false);
});

// Scenario: when a save is DROPPED (Safari Private Mode / quota), the app shows a
// dismissible role="alert" bar instead of silently losing progress. We simulate
// by making localStorage.setItem throw AFTER the initial blob is seeded.
test("dropped save surfaces the persistence-failure alert bar", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true }));
  // Break setItem for the progress key so the AppStore persist effect's write
  // fails -> raises the bar. The seed blob was already written by helpers'
  // earlier init script (via native setItem), so throwing on ALL later writes to
  // that key is safe: loadProgress reads it fine, only saves fail.
  await page.addInitScript(() => {
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
      if (k === "dilim.progress.v1") {
        throw new DOMException("QuotaExceededError", "QuotaExceededError");
      }
      return orig.call(this, k, v);
    };
  });
  await bootApp(page);

  // The app tried to persist (reconcile/boot save) and failed -> alert visible.
  await expect(page.getByRole("alert")).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole("alert")).toContainText(
    /Couldn't save your progress|Не удалось сохранить прогресс/,
  );
  // Dismissible.
  await page.getByRole("alert").getByRole("button").click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});
