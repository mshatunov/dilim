import { defineConfig, devices } from "@playwright/test";

// WF02 — E2E release gate. Runs against the PRODUCTION build served by
// `vite preview` (service worker ON), which is the whole point: SW registration,
// offline, localStorage persistence across reloads, View Transitions, TTS
// presence-checks and keyboard play can only be exercised in a real browser on
// the real bundle. Unit tests (vitest/jsdom) cover the pure logic; this covers
// the runtime the user actually gets.
//
// Determinism: individual specs seed a crafted `dilim.progress.v1` blob via
// page.addInitScript (see e2e/helpers.ts) where a from-scratch journey would be
// too slow; two specs still start from a genuinely empty state (onboarding +
// first-lesson) so the cold path stays covered.
const PORT = 4173;
const BASE_URL = `http://localhost:${PORT}`;

// Allow CI to add a retry, but locally keep retries at 0 so real flake is
// surfaced (AC1: zero flake across 3 consecutive runs) rather than masked.
const CI = !!process.env.CI;

export default defineConfig({
  testDir: "./e2e",
  // Use a `.e2e.ts` suffix (not the default `.spec.ts`/`.test.ts`) so Vitest's
  // default include pattern (`**/*.{test,spec}.*`) never collects these Playwright
  // specs and tries to run them under jsdom. Keeps `npm test` and `npm run e2e`
  // cleanly disjoint without editing the shared vite/vitest config.
  testMatch: "**/*.e2e.ts",
  // Guard the "< 3 min locally" gate: fail fast if a spec hangs.
  timeout: 30_000,
  expect: { timeout: 7_000 },
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  // Cap workers so the cold service-worker + preview server stays stable; the
  // suite is small enough that this still finishes well under the budget.
  workers: CI ? 2 : undefined,
  reporter: [["list"], ["html", { open: "never", outputFolder: "playwright-report" }]],

  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    // Deterministic viewport (mobile-first app; 480px is the frame max-width).
    viewport: { width: 390, height: 780 },
  },
  // NOTE: reduced motion is applied per-test via emulateMedia in the extended
  // `test` fixture (e2e/helpers.ts), because config-level `use.reducedMotion`
  // isn't reliably reflected in matchMedia in this Playwright build. Keeping the
  // control in one place (the fixture) also lets the motion-presence spec opt
  // out cleanly with `test.use({ motion: "no-preference" })`.

  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 780 },
        reducedMotion: "reduce",
      },
    },
    {
      // WebKit approximates iOS-Safari-class risks (SW quirks, no
      // SpeechRecognition, TTS voice availability, View Transitions support).
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 390, height: 780 },
        reducedMotion: "reduce",
      },
    },
  ],

  // Build once, serve the production bundle with the service worker enabled.
  // reuseExistingServer locally so re-runs are fast; CI always builds fresh.
  webServer: {
    command: "npm run build && npm run preview",
    url: BASE_URL,
    reuseExistingServer: !CI,
    timeout: 120_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
