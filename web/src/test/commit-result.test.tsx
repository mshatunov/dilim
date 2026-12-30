import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppProvider, useApp } from "../store/AppStore";

// A commit used to read its result from inside React's state updater. React runs the updater at
// once only when nothing else is waiting; otherwise the result was undefined, the lesson could
// not finish and its last button stopped working.
const results: unknown[] = [];
function Probe() {
  const { state, commit } = useApp();
  return (
    <button
      onClick={() => {
        results.push(commit((d) => (d.gems += 1)));
        results.push(commit((d) => (d.gems += 1)));
      }}
    >
      {state.gems}
    </button>
  );
}

describe("commit", () => {
  it("returns its result even when another change is already waiting", () => {
    localStorage.clear();
    results.length = 0;
    render(<AppProvider><Probe /></AppProvider>);
    const start = Number(screen.getByRole("button").textContent);
    act(() => screen.getByRole("button").click());
    expect(results).toEqual([start + 1, start + 2]);
    expect(screen.getByRole("button").textContent).toBe(String(start + 2));
  });
});
