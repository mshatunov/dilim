import { test, expect, seedProgress, bootApp, seedState, readProgress, unit1 } from "./helpers";
import { todaysQuests } from "../src/domain/quests";
import { freshState, systemClock } from "../src/domain/progress";
import type { ProgressState } from "../src/domain/types";

// Build an onboarded seed whose VOLUME quest for today is already complete (but
// unclaimed), so Home shows a live "Claim" affordance the spec can drive. The quest
// set is generated for the SAME tz the seed pins ("UTC", matching seedState) so its
// `date` equals the app's "today" on load and reconcile keeps the maxed progress
// instead of regenerating a fresh (empty) set.
function seedWithClaimableQuest(): ProgressState {
  const base = freshState(systemClock);
  base.tz = "UTC"; // align with seedState's tz override before generating quests
  const set = todaysQuests(base);
  const vol = set.quests.find((q) => q.kind === "volume")!;
  vol.progress = vol.target; // complete → claimable
  // The card appears after the first lesson.
  return seedState({ onboarded: true, gems: 100, quests: set, completedLessons: { [unit1.lessons[0].id]: 1 } });
}

// AC1/AC6: the daily-quest card renders on Home, a completed quest is claimable, and
// claiming banks its gems exactly once (idempotent) — verified on the real bundle.
test("daily quest: claim banks gems once", async ({ page }) => {
  const seed = seedWithClaimableQuest();
  const vol = seed.quests!.quests.find((q) => q.kind === "volume")!;
  await seedProgress(page, seed);
  await bootApp(page);

  // The quest card is present on Home.
  await expect(page.getByRole("heading", { level: 2, name: /Daily quests|Задания дня/ })).toBeVisible();

  // The completed volume quest exposes a Claim button (reward in the name).
  const claim = page.getByRole("button", { name: /(Claim|Забрать).*💎/ }).first();
  await expect(claim).toBeVisible();
  await claim.click();

  // Gems were banked once: starting 100 + the quest reward.
  await expect
    .poll(async () => (await readProgress(page))?.gems)
    .toBe(100 + vol.reward);

  // The claim affordance is gone (now "Claimed") — it can't be re-banked.
  await expect(page.getByRole("button", { name: /(Claim|Забрать).*💎/ })).toHaveCount(0);

  // The persisted quest is marked claimed.
  const after = await readProgress(page);
  expect(after?.quests?.quests.find((q) => q.id === vol.id)?.claimed).toBe(true);
});

// AC1: the card collapses/expands via its labelled toggle (a11y: aria-expanded).
test("daily quest card collapses and expands", async ({ page }) => {
  await seedProgress(page, seedWithClaimableQuest());
  await bootApp(page);

  const collapse = page.getByRole("button", { name: /Hide daily quests|Скрыть задания дня/ });
  await expect(collapse).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(3); // three quests listed
  await collapse.click();

  await expect(page.getByRole("listitem")).toHaveCount(0); // collapsed
  await expect(page.getByRole("button", { name: /Show daily quests|Показать задания дня/ })).toBeVisible();
});
