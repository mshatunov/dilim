// App Store screenshots (6.9", 1320×2868) + smoke test of the `build:ios` bundle in
// WebKit with a stubbed native bridge. Not part of the default gate:
//   npm run build:ios && npx vite preview --mode ios --outDir ../ios/www --port 4180
//   IOS_SHOTS=1 npx playwright test ios-shots.e2e.ts --project=webkit
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { devices, type Page } from "@playwright/test";
import { expect, seedProgress, seedState, test } from "./helpers";
import { addDays } from "../src/domain/progress";
import { getCourse } from "../src/domain/content";

const URL = "http://localhost:4180/";
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "shots-out", "ios");
const { defaultBrowserType: _, ...iphone } = devices["iPhone 15 Pro Max"];
test.use({ ...iphone, viewport: { width: 440, height: 956 }, deviceScaleFactor: 3 });
test.skip(({ browserName }) => browserName !== "webkit", "WKWebView is WebKit");
test.skip(!process.env.IOS_SHOTS, "on demand only");

const today = new Date().toISOString().slice(0, 10);

function livedIn(lang: "en" | "ru") {
  const lessons = getCourse(lang).units.slice(0, 3).flatMap((u) => u.lessons.map((l) => l.id));
  const words = getCourse(lang).units.slice(0, 3).flatMap((u) => u.vocab.map((v) => v.az));
  const base = seedState();
  return seedState({
    fromLang: lang,
    theme: "light",
    tutorialSeen: true,
    xp: { total: 640, today: 40, todayDate: today },
    dailyGoalXp: 50,
    xpByDay: Object.fromEntries([0, 1, 2, 3, 5, 6, 8, 9, 12, 13].map((d) => [addDays(today, -d), 20 + ((d * 17) % 45)])),
    streak: { ...base.streak, current: 4, longest: 9, lastActiveDate: today },
    gems: 180,
    completedLessons: Object.fromEntries(lessons.map((id) => [id, 1])),
    lexemeStrength: Object.fromEntries(
      words.map((w, i) => [w, { ...({ ease: 2.5, interval: 6, reps: 3, lapses: 0 } as object), due: addDays(today, i % 4 === 0 ? 0 : 5) }]),
    ) as never,
  });
}

async function boot(page: Page, lang: "en" | "ru") {
  const external: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => { if (!r.url().startsWith(URL) && !/^(data|blob):/.test(r.url())) external.push(r.url()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const posted: unknown[] = [];
    Object.assign(window, { __posted: posted, webkit: { messageHandlers: { dilim: { postMessage: async (m: unknown) => (posted.push(m), true) } } } });
  });
  await seedProgress(page, livedIn(lang));
  await page.goto(URL);
  await expect(page.getByRole("tab").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return { external, errors };
}

for (const lang of ["en", "ru"] as const) {
  test(`bundle works offline-only and captures ${lang}`, async ({ page }) => {
    const seen = await boot(page, lang);
    const shot = async (n: string) => { await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, lang, `${n}.png`) }); };
    const tabs = page.getByRole("tab");
    await shot("01-path");
    for (const [i, name] of ["02-map", "03-practice", "04-words", "05-profile"].entries()) { await tabs.nth(i + 1).click(); await shot(name); }

    // Last tab is Profile: the native reminder toggle works, web-only controls are gone.
    const toggle = page.getByLabel(/19:00/);
    await toggle.check();
    await expect(toggle).toBeChecked();
    const posted = (await page.evaluate(() => (window as unknown as { __posted: { type: string }[] }).__posted.map((m) => m.type)));
    expect(posted).toEqual(expect.arrayContaining(["persist", "notifyRequest", "notifySchedule"]));
    await expect(page.getByText(/anonymous usage stats|Анонимная статистика/)).toHaveCount(0);
    expect(await page.evaluate(() => document.fonts.check('700 20px "Baloo 2"'))).toBe(true);

    await tabs.first().click();
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const node = [...document.querySelectorAll<HTMLButtonElement>("main button")].filter((b) => {
        const r = b.getBoundingClientRect();
        return !b.disabled && r.width >= 56 && r.width <= 100 && Math.abs(r.width - r.height) < 12;
      }).at(-1);
      node?.click();
    });
    await page.waitForTimeout(700);
    await shot("06-lesson");
    expect(seen.errors).toEqual([]);
    expect(seen.external).toEqual([]);
  });
}
