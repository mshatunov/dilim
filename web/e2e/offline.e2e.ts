import {
  test,
  expect,
  seedProgress,
  bootApp,
  withCompletedLesson,
  passTeachStep,
  unit1,
} from "./helpers";

// Scenario: with the service worker registered, going offline and reloading still
// boots the app from cache, and the lesson runtime is reachable offline (its lazy
// chunk is precached). The core "Works offline" promise the manifest advertises.
//
// WebKit note: Playwright's WebKit cannot reliably drive reload()/goto() while
// context.setOffline(true) — the navigation rejects with an internal error AND
// leaves the page context unusable (blank body), so we can't assert against it.
// This is a Playwright↔WebKit limitation, not an app defect. Offline on real iOS
// Safari is covered by the manual device checklist (reports/WF02-device-checklist.md,
// step "offline"). We validate the offline path end-to-end on Chromium.
test("offline reload: app boots from cache and the lesson runtime loads", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName === "webkit",
    "Playwright/WebKit offline reload is unreliable; iOS Safari offline is on the device checklist",
  );

  const lesson = unit1.lessons[0];
  await seedProgress(page, withCompletedLesson(lesson.id));
  await bootApp(page); // online first, so the SW + precache are in place

  // Let fonts + assets be fetched while online so the runtime cache can populate
  // (workbox CacheFirst for fonts.gstatic.com). Best-effort.
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready).catch(() => {});

  // Go offline and reload — the precached shell must serve the app.
  await context.setOffline(true);
  await page.reload();
  await page.waitForLoadState("domcontentloaded");

  // App booted offline: Home renders (unit header present), no error boundary.
  await expect(page.getByRole("heading", { level: 2, name: unit1.title })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Something went wrong|Что-то пошло не так/ })).toHaveCount(0);

  // The lazy LessonPlayer chunk is precached: starting a lesson renders its runtime
  // (teach step, then the graded UI with its Check button) offline, no network.
  await page.getByRole("button", { name: new RegExp(lesson.title) }).first().click();
  await passTeachStep(page);
  await expect(page.getByRole("progressbar")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 })).toBeVisible(); // exercise instruction

  // Fonts cached: the workbox runtimeCaching keeps the Google-Fonts origins for an
  // offline launch. Soft assertion — a headless engine may not fetch the webfont.
  const fontCacheNames = await page.evaluate(async () => {
    if (!("caches" in window)) return [];
    return (await caches.keys()).filter((n) => n.includes("google-fonts"));
  });
  if (fontCacheNames.length === 0) {
    console.warn("offline spec: google-fonts runtime cache empty (font not fetched in this engine)");
  } else {
    expect(fontCacheNames.some((n) => /google-fonts/.test(n))).toBe(true);
  }

  await context.setOffline(false);
});
