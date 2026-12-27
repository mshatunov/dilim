// shots-gen.mjs — capture real app screenshots for the WF07 landing page.
//
// Drives the PRODUCTION build (served by `vite preview`) with Playwright chromium
// — the exact browser + bundle a user gets — seeds a realistic progress blob so
// the screens look lived-in (streak, crowns, known words), and writes optimized
// mobile-frame PNGs to public/shots/. Committed so the landing works without a
// live run; re-run after a UI change to refresh them.
//
// Not a test (no assertions) and not wired into `npm test` — it needs a running
// preview server + a browser. Run via `npm run shots` (which builds + previews +
// invokes this) OR point it at an already-running preview with SHOTS_BASE_URL.
//
// Zero new deps: @playwright/test (WF02, devDependency) + sharp (transitive) are
// already present. Deterministic seed → deterministic screens.

import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { mkdirSync } from "node:fs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(HERE, "..");
const SHOTS_DIR = resolve(WEB_ROOT, "public", "shots");
const BASE_URL = process.env.SHOTS_BASE_URL || "http://localhost:4173";
const STORAGE_KEY = "dilim.progress.v1";

// A lived-in but honest seed: a few units crowned, a healthy streak, some XP
// today, a pile of known words. Built to satisfy storage.ts migrate()/validate()
// the same way e2e/helpers.seedState does (start from the app's own freshState via
// the page, then overlay these fields — see below; we can't import TS here, so we
// overlay a partial and let the app's loader backfill).
const SEED_OVERLAY = {
  onboarded: true,
  tz: "UTC",
  fromLang: "en",
  theme: "light",
  xp: { total: 640, today: 40, todayDate: "__TODAY__" },
  dailyGoalXp: 50,
  streak: { current: 12, longest: 21, lastActiveDate: "__TODAY__", freezesAvailable: 1, freezeEquipped: true },
  hearts: { current: 5, max: 5, lastRefillTs: 0 },
  gems: 180,
  // Crown u1–u3 fully + a couple of u4 lessons so Home shows progress and Map has
  // a trail. Lesson ids are `${unitId}-l${n}`; crowning 2 lessons/unit is enough
  // for the path to render "done" nodes without faking the whole course.
  completedLessons: {
    "u1-l1": 1, "u1-l2": 1, "u1-l3": 1,
    "u2-l1": 1, "u2-l2": 1, "u2-l3": 1,
    "u3-l1": 1, "u3-l2": 1,
    "u4-l1": 1,
  },
};

// Dark-frame variant not needed for the landing; light matches the hero. We keep a
// second "words" capture that scrolls to show a filled list.
const SHOTS = [
  { file: "home-en.png", tab: "Learn", prep: null },
  { file: "words-en.png", tab: "Words", prep: null },
  { file: "profile-en.png", tab: "Profile", prep: null },
];

async function optimize(path) {
  // Downscale to a crisp 2x of the 240px display width (480px) and palette-compress
  // — keeps each shot well under ~60 kB so first load stays light.
  const sharp = (await import("sharp")).default;
  const buf = await sharp(path).resize({ width: 480 }).png({ compressionLevel: 9, palette: true }).toBuffer();
  const { writeFileSync } = await import("node:fs");
  writeFileSync(path, buf);
}

async function main() {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const today = new Date().toISOString().slice(0, 10);
  const overlay = JSON.parse(JSON.stringify(SEED_OVERLAY).replaceAll("__TODAY__", today));

  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: 2,
    reducedMotion: "reduce", // snap animations so captures are stable
    colorScheme: "light",
  });
  const page = await context.newPage();

  // Seed BEFORE app JS boots: read the app's own freshState by letting it init once,
  // then overlay our fields and reload. Simpler + robust: write a merged blob using
  // the app's loader tolerance (migrate() backfills anything we omit).
  await page.addInitScript(
    ({ key, blob }) => {
      try {
        const existing = window.localStorage.getItem(key);
        const base = existing ? JSON.parse(existing) : {};
        window.localStorage.setItem(key, JSON.stringify({ ...base, ...blob }));
      } catch {
        window.localStorage.setItem(key, JSON.stringify(blob));
      }
    },
    { key: STORAGE_KEY, blob: overlay },
  );

  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  // Let the SW claim + the one-time controllerchange reload settle.
  await page.waitForFunction(
    () => {
      const root = document.getElementById("root");
      return !!root && root.childElementCount > 0;
    },
    undefined,
    { timeout: 20_000 },
  ).catch(() => {});
  await page.waitForTimeout(700);

  // Dismiss the first-run "Tap here to start" coachmark so it doesn't sit on top of
  // the marketing captures (and doesn't intercept the lesson-open click).
  const gotItHome = page.getByRole("button", { name: /^(Got it|Понятно)/ });
  if (await gotItHome.count()) {
    await gotItHome.first().click().catch(() => {});
    await page.waitForTimeout(400);
  }

  for (const shot of SHOTS) {
    // Navigate via the bottom-nav tab (role=tab, accessible-name = label).
    const tab = page.getByRole("tab", { name: new RegExp(`^${shot.tab}`) });
    if (await tab.count()) {
      await tab.first().click();
      await page.waitForTimeout(500);
    }
    const out = join(SHOTS_DIR, shot.file);
    await page.screenshot({ path: out });
    await optimize(out);
    console.log(`shot: ${shot.file}`);
  }

  // Lesson screen: open the next available lesson node from Home and snap an
  // exercise. The path nodes are round buttons; the one the learner can play is
  // ENABLED (completed/locked ones are disabled). We click the first enabled path
  // node (skipping the nav tabs and any header buttons by scoping to the main).
  try {
    const home = page.getByRole("tab", { name: /^Learn/ });
    if (await home.count()) {
      await home.first().click();
      await page.waitForTimeout(500);
    }
    // Enabled, circular path buttons live in the serpentine. Pick the first that is
    // enabled and sits below the header (the lesson trail). Fall back to any enabled
    // button whose accessible name looks like a lesson (unit title + "Lesson").
    const clicked = await page.evaluate(() => {
      const btns = Array.from(document.querySelectorAll("main button, #root button"));
      // A path lesson node: enabled, roughly 68px round, not a nav tab.
      const node = btns.find((b) => {
        if (b.disabled) return false;
        if (b.getAttribute("role") === "tab") return false;
        const r = b.getBoundingClientRect();
        return r.width >= 56 && r.width <= 96 && Math.abs(r.width - r.height) < 12 && r.top > 120;
      });
      if (node) { node.click(); return true; }
      return false;
    });
    if (clicked) {
      await page.waitForTimeout(800);
      // Dismiss teach-step ("Got it →") to land on an actual exercise.
      const gotIt = page.getByRole("button", { name: /Got it|Понятно/ });
      if (await gotIt.count()) {
        await gotIt.first().click().catch(() => {});
        await page.waitForTimeout(600);
      }
      const out = join(SHOTS_DIR, "lesson-en.png");
      await page.screenshot({ path: out });
      await optimize(out);
      console.log("shot: lesson-en.png");
    } else {
      console.warn("shots: no enabled lesson node found — lesson capture skipped");
    }
  } catch (err) {
    console.warn(`shots: lesson capture skipped (${err.message})`);
  }

  await browser.close();
  console.log(`shots-gen: wrote screenshots to ${SHOTS_DIR}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
