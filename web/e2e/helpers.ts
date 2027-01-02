// Shared E2E helpers — deterministic seed states + a UI answering engine.
//
// The answering engine imports the SAME course data + graders the app renders
// (`getCourse("en")` is cached, so the objects a spec reads are identical to the
// ones the running bundle uses). That lets a spec answer any exercise correctly
// (or force a first-try miss) by driving the real UI — clicking the tile whose
// visible text equals the ideal choice, typing the accepted string, arranging
// word-bank tiles in order — WITHOUT knowing content internals beyond the public
// domain API. This mirrors journey.test.ts at the browser level.
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { getCourse } from "../src/domain/content";
import { canonicalLexeme, type Exercise, type Lesson, type ProgressState } from "../src/domain/types";
import { freshState } from "../src/domain/progress";

export const STORAGE_KEY = "dilim.progress.v1";

// Extended fixture: force reduced motion by default. The config `use.reducedMotion`
// isn't reliably reflected in matchMedia in this Playwright build (verified), so we
// emulate it explicitly per test. The app then snaps every animation to its final
// state (index.css caps iteration-count under the reduce media query), which makes
// element-stability deterministic — the active lesson node otherwise bobs forever
// (anim-bob: infinite) and never satisfies Playwright's stability check.
//
// A spec that must observe motion PRESENCE opts out with:
//   test.use({ motion: "no-preference" })
type MotionPref = "reduce" | "no-preference";
export const test = base.extend<{ motion: MotionPref }>({
  motion: ["reduce", { option: true }],
  // The provide-fixture callback is named `provide` (not the Playwright-idiomatic
  // `use`) purely so the lint's rules-of-hooks heuristic doesn't mistake it for
  // React's `use()` hook — it's an ordinary async callback, not a hook.
  page: async ({ page, motion }, provide) => {
    await page.emulateMedia({ reducedMotion: motion });
    await provide(page);
  },
});
export { expect };

// English course (the default) — same instance the app builds under fromLang="en".
export const course = getCourse("en");
export const unit1 = course.units[0];

// A crafted, valid ProgressState seed. Starts from freshState() (schemaVersion 4,
// full economy) and applies overrides, so it always satisfies storage.ts
// migrate()/mergeOntoFresh() and isValidProgressState — old-blob discipline holds.
export function seedState(overrides: Partial<ProgressState> = {}): ProgressState {
  const base = freshState();
  return {
    ...base,
    onboarded: true,
    // A fixed IANA zone keeps "today" derivation identical across machines.
    tz: "UTC",
    ...overrides,
  };
}

// Inject a seed blob BEFORE app JS boots, so loadProgress() adopts it. Must be
// called before page.goto(). Pass `null` to explicitly start from a clean slate.
//
// IMPORTANT: an addInitScript re-runs on EVERY navigation, including reloads. If
// this unconditionally re-wrote the seed, a page.reload() would clobber whatever
// the app just persisted (crown/XP) with the pristine seed — masking real
// persistence as a "wipe". So we seed exactly ONCE per context, guarded by a
// sentinel key: on the first load we apply the seed; on later reloads we leave
// the app's own persisted blob untouched.
export async function seedProgress(page: Page, state: ProgressState | null): Promise<void> {
  await page.addInitScript(
    ({ key, sentinel, blob }) => {
      if (window.localStorage.getItem(sentinel)) return; // already seeded this ctx
      window.localStorage.setItem(sentinel, "1");
      if (blob === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, blob);
    },
    { key: STORAGE_KEY, sentinel: "__dilim_e2e_seeded", blob: state === null ? null : JSON.stringify(state) },
  );
}

// Write an ARBITRARY raw string as the progress blob (for the corrupt-blob spec).
// Same once-per-context guard as seedProgress so a reload doesn't re-corrupt a
// blob the app already healed.
export async function seedRawProgress(page: Page, raw: string): Promise<void> {
  await page.addInitScript(
    ({ key, sentinel, val }) => {
      if (window.localStorage.getItem(sentinel)) return;
      window.localStorage.setItem(sentinel, "1");
      window.localStorage.setItem(key, val);
    },
    { key: STORAGE_KEY, sentinel: "__dilim_e2e_seeded", val: raw },
  );
}

// Navigate to the app and WAIT for the service worker to take control before
// returning. This is essential against the production preview: main.tsx reloads
// the page exactly once on the first `controllerchange` (so stale lazy-chunk
// hashes can't 404 after an autoUpdate). Any interaction dispatched before that
// reload is discarded — the page reloads out from under it. Waiting for
// `serviceWorker.ready` + a short settle makes every spec deterministic.
//
// `waitForController: false` skips the controller wait (used by the corrupt-blob
// boot spec and the offline path, where we only need first paint).
export async function bootApp(
  page: Page,
  opts: { waitForController?: boolean } = {},
): Promise<void> {
  const { waitForController = true } = opts;
  await page.goto("/");
  if (waitForController) {
    // Resolve once the SW controls the page (or immediately if SW is unsupported).
    // waitForFunction auto-retries across the controllerchange reload, so it
    // doesn't throw "execution context destroyed" mid-navigation.
    await page
      .waitForFunction(
        () => !("serviceWorker" in navigator) || !!navigator.serviceWorker.controller,
        undefined,
        { timeout: 15_000 },
      )
      .catch(() => {
        /* SW never claimed (e.g. WebKit quirk) — proceed; specs still assert paint */
      });
  }
  // Wait until React has actually mounted (root has content) AND the network is
  // idle, so the one-time controllerchange reload has fully settled before any
  // spec touches the page (guards against a mid-reload destroyed context).
  await page.waitForLoadState("domcontentloaded");
  await page
    .waitForFunction(() => {
      const root = document.getElementById("root");
      return !!root && root.childElementCount > 0 && !!document.querySelector("h1,[role='status']");
    }, undefined, { timeout: 15_000 })
    .catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
}

// Read the persisted progress blob back out of the page (post-action assertions).
export async function readProgress(page: Page): Promise<ProgressState | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), STORAGE_KEY);
  return raw ? (JSON.parse(raw) as ProgressState) : null;
}

// Mark a lesson complete in a seed so heartSafe (first-ever lesson) is OFF and
// hearts actually deplete on a miss. Seeds one crown for `lessonId`.
export function withCompletedLesson(
  lessonId: string,
  extra: Partial<ProgressState> = {},
): ProgressState {
  return seedState({
    completedLessons: { [lessonId]: 1 },
    ...extra,
  });
}

// The last tap submits these, so there is no Check to press.
const ONE_TAP = new Set(["select_image", "multiple_choice", "listen_choose", "match_pairs", "speak"]);

// ---- The answering engine ---------------------------------------------------

// The lesson container (LessonPlayer root) — focused for keyboard shortcuts.
const lessonRoot = (page: Page) => page.locator("main[tabindex='-1'], div[tabindex='-1']").first();

// Dismiss the teach-step ("Meet these words") if it's showing. New-word lessons
// with no crown open on it; already-crowned or review lessons skip it. The teach
// screen mounts a frame or two after the lesson route commits, so we WAIT briefly
// for its "Got it" button before deciding it's absent (otherwise a too-early
// visibility check skips it and the first exercise click lands on a teach card).
export async function passTeachStep(page: Page): Promise<void> {
  const gotIt = page.getByRole("button", { name: /Got it →|Понятно →/ });
  const appeared = await gotIt
    .waitFor({ state: "visible", timeout: 4_000 })
    .then(() => true)
    .catch(() => false);
  if (appeared) {
    await gotIt.click();
    await gotIt.waitFor({ state: "detached", timeout: 4_000 }).catch(() => {});
  }
}

// The word-bank tiles live in the LAST `.flex.flex-wrap` div of the exercise (the
// answer strip above is `.border-b-2`). Scoping clicks here avoids re-selecting a
// placed tile in the strip. `.first()` guards against the (rare) duplicate-text
// tile — exact-text match already distinguishes "Salam" from "Salam,".
function bankTile(page: Page, text: string): Locator {
  return page.locator("div.flex.flex-wrap").last().getByRole("button", { name: exactRe(text) }).first();
}

// Answer ONE exercise correctly by driving its real UI, given the Exercise object.
async function answerCorrectly(page: Page, ex: Exercise): Promise<void> {
  switch (ex.type) {
    case "select_image": {
      // Correct choice id -> its visible label (unit 1/2 always print labels).
      const label = ex.choices.find((c) => c.id === ex.correctId)?.label ?? "";
      // Click the choice tile carrying that label. Labels are unique per set.
      await page.getByRole("button", { name: new RegExp(escapeRe(label)) }).first().click();
      break;
    }
    case "multiple_choice":
    case "listen_choose": {
      await page.getByRole("button", { name: exactRe(ex.correct) }).first().click();
      break;
    }
    case "translate": {
      // Two shapes: (a) whole-phrase distractors — one tile equals the answer;
      // (b) scrambled words — assemble in the order that spells `display`.
      const single = ex.wordBank.find((tile) => ex.accepted.includes(canonicalLexeme(tile)));
      const order = single != null ? [single] : (ex.display ?? ex.accepted[0]).split(" ");
      for (const token of order) await bankTile(page, token).click();
      break;
    }
    case "arrange": {
      // Always multi-tile: tap tiles matching correctOrder in sequence (original
      // casing/punctuation, so "Salam," is distinct from a "Salam" distractor).
      for (const token of ex.correctOrder) await bankTile(page, token).click();
      break;
    }
    case "type_answer": {
      await page.getByRole("textbox").fill(ex.display ?? ex.accepted[0]);
      break;
    }
    case "match_pairs": {
      // Tap each az tile then its en gloss. Pair identity is the shared id.
      for (const p of ex.pairs) {
        await page.getByRole("button", { name: exactRe(p.az) }).first().click();
        await page.getByRole("button", { name: exactRe(p.en) }).first().click();
      }
      break;
    }
    case "speak": {
      // WebKit / most Chromium here expose no SpeechRecognition -> self-rate row.
      // Rate 5 ("said it well") -> emits the accepted phrase -> graded correct.
      // Where SpeechRecognition IS present we can't drive real speech; the
      // self-rate row is still rendered as the primary fallback, so click it.
      const five = page.getByRole("button", { name: "5", exact: true });
      if (await five.isVisible().catch(() => false)) await five.click();
      break;
    }
  }
}

// Answer a CHOICE exercise (select_image / multiple_choice / listen_choose)
// INCORRECTLY by clicking a wrong option. Returns the wrong label clicked so the
// caller can assert the red/danger styling on exactly that tile.
export async function answerChoiceWrong(page: Page, ex: Exercise): Promise<string> {
  let wrong: string;
  if (ex.type === "select_image") {
    const bad = ex.choices.find((c) => c.id !== ex.correctId);
    wrong = bad?.label ?? "";
  } else if (ex.type === "multiple_choice" || ex.type === "listen_choose") {
    wrong = ex.choices.find((c) => c !== ex.correct) ?? "";
  } else {
    throw new Error(`answerChoiceWrong: ${ex.type} is not a choice exercise`);
  }
  await page.getByRole("button", { name: exactRe(wrong) }).first().click();
  return wrong;
}

// The lesson progressbar announces "Question A of B" via aria-valuetext. B counts
// the lesson's own questions: a repeat of a missed one does not change it.
export async function questionTotal(page: Page): Promise<number> {
  const vt = await page.getByRole("progressbar").getAttribute("aria-valuetext");
  const m = vt?.match(/(\d+)\D+(\d+)/); // "Question A of B" / "Вопрос A из B"
  return m ? Number(m[2]) : NaN;
}

// Play a whole lesson to the Complete screen, answering everything correctly.
// `lesson` is the Lesson object (so we know the exercise sequence). Re-queued
// clones only appear after a miss, so a clean run never adds items.
export async function playLessonCorrectly(page: Page, lesson: Lesson): Promise<void> {
  await passTeachStep(page);
  for (const ex of lesson.exercises) {
    const asked = await page.getByRole("progressbar").getAttribute("aria-valuetext");
    await answerCorrectly(page, ex);
    if (ONE_TAP.has(ex.type)) {
      // A right answer moves on by itself: wait for the next question or the result.
      await expect(page.locator(`[role="progressbar"][aria-valuetext="${asked}"]`)).toHaveCount(0);
      continue;
    }
    await clickCheck(page);
    await clickContinue(page);
  }
  // A clean run may still surface the mistakes-review only if there were misses;
  // there weren't, so the Complete screen should be reachable.
}

// Click the "Check" button (input phase) and wait for the graded phase.
export async function clickCheck(page: Page): Promise<void> {
  await page.getByRole("button", { name: exactRe(/^(Check|Проверить)$/) }).click();
}

// Click "Continue" (or "Out of hearts") after a graded answer.
export async function clickContinue(page: Page): Promise<void> {
  const btn = page.getByRole("button", {
    name: /^(Continue|Продолжить|Out of hearts|Жизни кончились)$/,
  });
  await btn.click();
}

// Focus the lesson root and send a key (keyboard-only playthrough).
export async function pressInLesson(page: Page, key: string): Promise<void> {
  await lessonRoot(page).focus();
  await page.keyboard.press(key);
}

// ---- small regex utils ------------------------------------------------------

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
// Anchor a literal so getByRole name-match doesn't also match a superstring
// (e.g. "Xeyr" vs a tile containing it). Accessible-name match is already
// whole-string for these buttons, but anchoring keeps it robust.
function exactRe(s: string | RegExp): RegExp {
  if (s instanceof RegExp) return s;
  return new RegExp(`^${escapeRe(s)}$`);
}

export { lessonRoot };
