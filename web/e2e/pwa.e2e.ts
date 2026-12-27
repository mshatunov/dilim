import { test, expect, seedProgress, bootApp, seedState } from "./helpers";

// Scenario: the PWA is installable — the web manifest is reachable and well-formed,
// and the service worker registers and reaches an active/ready state on preview.
test("PWA manifest is reachable and correctly shaped", async ({ page, request }) => {
  await seedProgress(page, seedState({ onboarded: true }));
  await bootApp(page);

  // The document links a manifest; fetch it and validate the core fields.
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href, "no <link rel=manifest> in the document").toBeTruthy();

  const res = await request.get(new URL(href!, page.url()).toString());
  expect(res.ok()).toBeTruthy();
  const manifest = await res.json();
  expect(manifest.name).toContain("Dilim");
  expect(manifest.display).toBe("standalone");
  expect(Array.isArray(manifest.icons)).toBe(true);
  expect(manifest.icons.length).toBeGreaterThan(0);
  // Brand/legal hygiene: no "Duolingo" anywhere in the public manifest copy.
  expect(JSON.stringify(manifest).toLowerCase()).not.toContain("duolingo");
});

test("service worker registers and becomes ready on preview", async ({ page }) => {
  await seedProgress(page, seedState({ onboarded: true }));
  await bootApp(page);

  // navigator.serviceWorker.ready resolves once a SW is active + controlling.
  const ready = await page.evaluate(async () => {
    if (!("serviceWorker" in navigator)) return false;
    const reg = await navigator.serviceWorker.ready;
    return !!reg.active;
  });
  expect(ready).toBe(true);
});
