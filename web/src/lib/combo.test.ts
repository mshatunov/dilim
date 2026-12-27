import { describe, it, expect } from "vitest";
import { nextCombo, comboVisible, COMBO_MIN } from "./combo";

describe("nextCombo", () => {
  it("increments the run on a correct answer", () => {
    expect(nextCombo(0, true)).toBe(1);
    expect(nextCombo(1, true)).toBe(2);
    expect(nextCombo(4, true)).toBe(5);
  });

  it("resets to 0 on a wrong answer, whatever the run was", () => {
    expect(nextCombo(0, false)).toBe(0);
    expect(nextCombo(1, false)).toBe(0);
    expect(nextCombo(7, false)).toBe(0);
  });

  it("accumulates across a correct→correct→correct run", () => {
    let c = 0;
    c = nextCombo(c, true); // 1
    c = nextCombo(c, true); // 2
    c = nextCombo(c, true); // 3
    expect(c).toBe(3);
  });

  it("a single wrong in the middle breaks the run and it rebuilds from 0", () => {
    let c = 0;
    c = nextCombo(c, true); // 1
    c = nextCombo(c, true); // 2
    c = nextCombo(c, false); // 0 — miss
    expect(c).toBe(0);
    c = nextCombo(c, true); // 1
    expect(c).toBe(1);
  });

  it("never goes negative even from a malformed prior value", () => {
    expect(nextCombo(-5, true)).toBe(1);
    expect(nextCombo(-5, false)).toBe(0);
  });
});

describe("comboVisible", () => {
  it("hides a lone correct (combo 1) — a single answer is not a streak", () => {
    expect(comboVisible(0)).toBe(false);
    expect(comboVisible(1)).toBe(false);
  });

  it("shows from COMBO_MIN (2-in-a-row) upward", () => {
    expect(COMBO_MIN).toBe(2);
    expect(comboVisible(2)).toBe(true);
    expect(comboVisible(3)).toBe(true);
    expect(comboVisible(10)).toBe(true);
  });
});
