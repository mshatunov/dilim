import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AppProvider } from "../store/AppStore";
import { Home } from "../screens/Home";
import { getCourse } from "../domain/content";
import { freshState, systemClock } from "../domain/progress";
import { applyTestOut, unitsInSection } from "../domain/checkpoint";
import { saveProgress } from "../store/storage";

beforeEach(() => localStorage.clear());

const course = getCourse("en");

// Seed a persisted state and let AppProvider load it.
function seed(mutate: (s: ReturnType<typeof freshState>) => void) {
  const s = freshState(systemClock);
  s.onboarded = true;
  mutate(s);
  saveProgress(s);
}

describe("Home — section checkpoint node", () => {
  it("renders an AVAILABLE checkpoint (test-out) affordance when a section is reached but not cleared", () => {
    seed(() => {}); // fresh: section 0 reached (u1 unlocked), not cleared
    render(
      <AppProvider>
        <Home onStart={() => {}} />
      </AppProvider>,
    );
    // The between-sections checkpoint node for section 0 is available.
    expect(screen.getByLabelText(/section 1 checkpoint — available/i)).toBeInTheDocument();
    // The frontier "test out" shortcut appears too (there are 2 test-out affordances
    // for the frontier: the header shortcut + the boundary node).
    expect(screen.getAllByText(/test out/i).length).toBeGreaterThanOrEqual(1);
  });

  it("shows a PASSED checkpoint once the section is cleared (via test-out)", () => {
    seed((s) => {
      applyTestOut(s, course, 0, systemClock); // crown section 0
    });
    render(
      <AppProvider>
        <Home onStart={() => {}} />
      </AppProvider>,
    );
    expect(screen.getByLabelText(/section 1 checkpoint — passed/i)).toBeInTheDocument();
  });
});

describe("Home — unlock interplay after test-out", () => {
  it("testing out section 0 unlocks u7's first lesson (playable, not locked)", () => {
    seed((s) => {
      applyTestOut(s, course, 0, systemClock); // sections 0 done → u7 unlocks
    });
    const onStart = vi.fn();
    render(
      <AppProvider>
        <Home onStart={onStart} />
      </AppProvider>,
    );
    // u7's first lesson node must NOT be locked. Its aria-label carries the unit
    // title + lesson title, and would include "(locked)" if gated — assert it isn't.
    const u7 = course.units[6];
    const firstLesson = u7.lessons[0];
    const label = new RegExp(`${u7.title}.*${firstLesson.title}`, "i");
    const node = screen.getByLabelText(label);
    expect(node).not.toBeDisabled();
    expect(node.getAttribute("aria-label") ?? "").not.toMatch(/locked/i);
    // And tapping it routes into that lesson (real play, not a checkpoint).
    fireEvent.click(node);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart.mock.calls[0][1].id).toBe(firstLesson.id);
  });

  it("a section that hasn't been reached shows a LOCKED checkpoint", () => {
    seed(() => {}); // fresh — only section 0 reached
    render(
      <AppProvider>
        <Home onStart={() => {}} />
      </AppProvider>,
    );
    // Section 2's checkpoint (gates section 3) is locked on a fresh account.
    expect(screen.getByLabelText(/section 3 checkpoint — locked/i)).toBeInTheDocument();
  });

  it("the last section carries NO boundary checkpoint (nothing to unlock past it)", () => {
    seed(() => {}); // fresh
    render(
      <AppProvider>
        <Home onStart={() => {}} />
      </AppProvider>,
    );
    // 25 units = 4 sections of 6 + 1 → boundary checkpoints only after S0..S3 (labels
    // "Section 1/2/3/4 checkpoint"); there is no "Section 5 checkpoint".
    expect(screen.getByLabelText(/section 4 checkpoint/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/section 5 checkpoint/i)).not.toBeInTheDocument();
    // sanity: the last section's units are what we expect.
    expect(unitsInSection(course, 4).map((u) => u.id)).toEqual(["u25"]);
  });
});
