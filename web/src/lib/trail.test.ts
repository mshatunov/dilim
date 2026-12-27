import { describe, it, expect } from "vitest";
import { trailAccentPointCount } from "./trail";

describe("trailAccentPointCount", () => {
  it("tints nothing when no lesson is done (single point → no segment)", () => {
    // frontier 0, active node is index 0; slice(0,1) is one point → caller draws
    // no accent line (needs ≥2 points for a segment).
    expect(trailAccentPointCount(0, 4)).toBe(1);
  });

  it("covers the completed run plus the segment into the active node", () => {
    // 2 of 4 done → nodes [done,done,active,locked]; accent reaches through the
    // active node (index 2) → 3 points → segments 0→1 and 1→2 tinted.
    expect(trailAccentPointCount(2, 4)).toBe(3);
  });

  it("tints the whole trail when the unit is complete", () => {
    // done === total: clamp so we don't index past the last node.
    expect(trailAccentPointCount(4, 4)).toBe(4);
  });

  it("clamps a frontier that overshoots the node count", () => {
    expect(trailAccentPointCount(9, 4)).toBe(4);
  });

  it("never returns a negative count for a negative frontier", () => {
    expect(trailAccentPointCount(-3, 4)).toBe(0);
  });

  it("returns 0 for an empty unit", () => {
    expect(trailAccentPointCount(0, 0)).toBe(0);
    expect(trailAccentPointCount(5, 0)).toBe(0);
  });

  it("single-node unit: 1 done tints its (nonexistent) segment count safely", () => {
    // 1 node, 1 done → clamp to 1 point (no segment to draw, caller guards).
    expect(trailAccentPointCount(1, 1)).toBe(1);
  });
});
