import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AppProvider, useApp } from "../store/AppStore";
import { QuestCard } from "./QuestCard";
import { RepairSheet } from "./RepairSheet";
import { todaysQuests } from "../domain/quests";
import { freshState, systemClock } from "../domain/progress";
import type { ProgressState } from "../domain/types";

const KEY = "dilim.progress.v1";
beforeEach(() => localStorage.clear());

// Seed an onboarded blob with a fully-completed (but unclaimed) volume quest for
// today, so the card renders a live "Claim" affordance the test can drive.
function seedWithClaimableQuest(overrides: Partial<ProgressState> = {}): ProgressState {
  const s = freshState(systemClock);
  s.onboarded = true;
  s.gems = 100;
  const today = systemClock.today(s.tz);
  // Force a known, deterministic set and max the volume quest.
  s.quests = todaysQuests(s);
  const vol = s.quests.quests.find((q) => q.kind === "volume")!;
  vol.progress = vol.target;
  s.quests.date = today;
  return { ...s, ...overrides };
}

// A tiny harness: mirrors Home's derive (todaysQuests(state)) so the card re-reads
// the live set after a claim commit.
function QuestHarness() {
  const { state } = useApp();
  return <QuestCard set={todaysQuests(state)} />;
}

describe("QuestCard integration", () => {
  it("renders the three daily quests with a title", () => {
    localStorage.setItem(KEY, JSON.stringify(seedWithClaimableQuest()));
    render(
      <AppProvider>
        <QuestHarness />
      </AppProvider>,
    );
    expect(screen.getByText(/Daily quests/)).toBeInTheDocument();
    // Three list items (the quests).
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("claiming a completed quest banks its gems exactly once and announces it", () => {
    const seed = seedWithClaimableQuest();
    const vol = seed.quests!.quests.find((q) => q.kind === "volume")!;
    localStorage.setItem(KEY, JSON.stringify(seed));
    render(
      <AppProvider>
        <QuestHarness />
      </AppProvider>,
    );

    // The claim button carries the reward in its accessible name.
    const claimBtn = screen.getByRole("button", { name: /Claim.*💎/ });
    fireEvent.click(claimBtn);

    // Gems were banked (read back from the persisted blob) and the quest is claimed.
    const after = JSON.parse(localStorage.getItem(KEY)!) as ProgressState;
    expect(after.gems).toBe(100 + vol.reward);
    const claimedQuest = after.quests!.quests.find((q) => q.id === vol.id)!;
    expect(claimedQuest.claimed).toBe(true);

    // A polite live region announced the payout.
    const live = document.querySelector('[role="status"][aria-live="polite"]');
    expect(live?.textContent ?? "").toMatch(/\d+/);

    // The claim affordance is gone (now shows "Claimed"); a second click can't re-pay.
    expect(screen.queryByRole("button", { name: /Claim.*💎/ })).toBeNull();
  });

  it("collapses and expands via the labelled toggle", () => {
    localStorage.setItem(KEY, JSON.stringify(seedWithClaimableQuest()));
    render(
      <AppProvider>
        <QuestHarness />
      </AppProvider>,
    );
    const toggle = screen.getByRole("button", { name: /Hide daily quests/ });
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    fireEvent.click(toggle);
    // Collapsed: the list is gone, the toggle flips to "Show".
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(screen.getByRole("button", { name: /Show daily quests/ })).toBeInTheDocument();
  });
});

describe("RepairSheet integration", () => {
  // Seed a save whose streak just broke inside the 48h window so canRepairStreak is
  // true and the sheet renders its offer.
  function seedBrokenStreak(): ProgressState {
    const s = freshState(systemClock);
    s.onboarded = true;
    s.gems = 1000;
    const today = systemClock.today(s.tz);
    s.streak.current = 0;
    s.streak.lastStreak = 5;
    s.streak.brokenAt = today; // broke today → well inside the window
    return s;
  }

  it("shows the offer and repairs the streak on confirm", () => {
    localStorage.setItem(KEY, JSON.stringify(seedBrokenStreak()));
    render(
      <AppProvider>
        <RepairSheet onClose={() => {}} />
      </AppProvider>,
    );
    // Offer copy names the lost length.
    expect(screen.getByText(/5-day streak broke/)).toBeInTheDocument();
    // Cost = min(300, 20×5) = 100.
    const repairBtn = screen.getByRole("button", { name: /Repair streak.*100/ });
    fireEvent.click(repairBtn);

    const after = JSON.parse(localStorage.getItem(KEY)!) as ProgressState;
    expect(after.streak.current).toBe(5); // restored
    expect(after.gems).toBe(1000 - 100); // charged
    expect(after.streak.brokenAt ?? null).toBeNull(); // offer consumed
    // Success beat announced.
    expect(screen.getByText(/Streak restored/)).toBeInTheDocument();
  });
});
