// A cloud build's extra UI (CLOUD forced on; no session, so no client is loaded).
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppProvider } from "../store/AppStore";
import { AboutSheet } from "../components/AboutSheet";
import { Onboarding } from "../screens/Onboarding";
import { Profile } from "../screens/Profile";
import { readStored, saveProgress } from "../store/storage";
import { freshState } from "../domain/progress";
import { toContent } from "../domain/cloudState";

vi.mock("../lib/config", async (original) => ({ ...(await original<typeof import("../lib/config")>()), CLOUD: true }));

describe("cloud build UI", () => {
  it("offers sign-in in Profile", () => {
    render(<AppProvider><Profile /></AppProvider>);
    expect(screen.getByRole("heading", { name: "Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
  });

  it("offers sign-in on the first screen", () => {
    render(<AppProvider><Onboarding onDone={() => {}} /></AppProvider>);
    expect(screen.getByRole("button", { name: "I already have progress - sign in" })).toBeInTheDocument();
  });

  it("leaves onboarding when sign-in brought an onboarded account", () => {
    const s = freshState();
    s.onboarded = true;
    s.cloud = { userId: "u1", revision: 1, base: toContent(s) };
    saveProgress(s);
    const done = vi.fn();
    render(<AppProvider><Onboarding onDone={done} /></AppProvider>);
    expect(done).toHaveBeenCalled();
    localStorage.clear();
  });

  it("resets only this device when signed out, and says so", () => {
    const s = freshState();
    s.onboarded = true;
    s.completedLessons = { a: 1 };
    s.cloud = { userId: "u1", revision: 1, base: toContent(s) };
    saveProgress(s);
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<AppProvider><Profile /></AppProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Reset all progress" }));
    expect(ask).toHaveBeenCalledWith(expect.stringMatching(/on this device.*copy in your account stays/));
    expect(readStored()!.completedLessons).toEqual({});
    expect(readStored()).not.toHaveProperty("cloud");
    ask.mockRestore();
    localStorage.clear();
  });

  it("does not claim there is no account", () => {
    render(<AppProvider><AboutSheet onClose={() => {}} /></AppProvider>);
    expect(screen.queryByText(/No account, no/)).not.toBeInTheDocument();
    expect(screen.getByText(/database in the EU/)).toBeInTheDocument();
  });
});
