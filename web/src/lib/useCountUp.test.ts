import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCountUp } from "./useCountUp";

// A deterministic requestAnimationFrame driver: frames only advance when the
// test calls `flush(nowMs)`, so we control the tween timeline exactly.
function installRafDriver() {
  let queue: Array<(t: number) => void> = [];
  const raf = vi.fn((cb: (t: number) => void) => {
    queue.push(cb);
    return queue.length; // non-zero handle
  });
  const caf = vi.fn(() => {
    queue = [];
  });
  vi.stubGlobal("requestAnimationFrame", raf as unknown as typeof requestAnimationFrame);
  vi.stubGlobal("cancelAnimationFrame", caf as unknown as typeof cancelAnimationFrame);
  // Drive `performance.now` too so easing is a pure function of our fed time.
  const nowSpy = vi.spyOn(performance, "now");
  return {
    /** Run every queued frame callback with the given timestamp (ms). */
    flush(nowMs: number) {
      nowSpy.mockReturnValue(nowMs);
      const pending = queue;
      queue = [];
      act(() => {
        for (const cb of pending) cb(nowMs);
      });
    },
    setStart(nowMs: number) {
      nowSpy.mockReturnValue(nowMs);
    },
    get frameCount() {
      return queue.length;
    },
  };
}

describe("useCountUp", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("snaps to the initial value on first mount (no intro tween)", () => {
    const { result } = renderHook(() => useCountUp(42));
    expect(result.current).toBe(42);
  });

  it("snaps instantly when reduced motion is on — no intermediate frames", () => {
    const driver = installRafDriver();
    const { result, rerender } = renderHook(({ v }) => useCountUp(v, { reduced: true }), {
      initialProps: { v: 10 },
    });
    expect(result.current).toBe(10);
    rerender({ v: 250 });
    // Reduced path never schedules a frame; the display is already final.
    expect(result.current).toBe(250);
    expect(driver.frameCount).toBe(0);
  });

  it("animates between values and converges EXACTLY on the final value", () => {
    const driver = installRafDriver();
    driver.setStart(1000); // t0 captured on the effect after the value change
    const { result, rerender } = renderHook(({ v }) => useCountUp(v, { reduced: false, duration: 500 }), {
      initialProps: { v: 0 },
    });
    expect(result.current).toBe(0); // first mount snaps

    rerender({ v: 100 }); // schedules the tween (t0 = 1000)
    // Mid-flight: eased, strictly between start and target, monotonic upward.
    driver.flush(1000 + 250); // 50% elapsed
    const mid = result.current;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);

    driver.flush(1000 + 400); // 80% elapsed — further along
    expect(result.current).toBeGreaterThanOrEqual(mid);
    expect(result.current).toBeLessThan(100);

    // At/after duration it lands exactly on the target (no rounding drift).
    driver.flush(1000 + 500);
    expect(result.current).toBe(100);
    // Tween finished → no further frame queued.
    expect(driver.frameCount).toBe(0);
  });

  it("counts DOWN and still lands exactly on the target", () => {
    const driver = installRafDriver();
    driver.setStart(0);
    const { result, rerender } = renderHook(({ v }) => useCountUp(v, { reduced: false, duration: 500 }), {
      initialProps: { v: 5 },
    });
    rerender({ v: 2 });
    driver.flush(250);
    expect(result.current).toBeLessThanOrEqual(5);
    expect(result.current).toBeGreaterThanOrEqual(2);
    driver.flush(600); // past duration
    expect(result.current).toBe(2);
  });

  it("does not restart or drift when re-rendered with an unchanged value", () => {
    const driver = installRafDriver();
    driver.setStart(0);
    const { result, rerender } = renderHook(({ v }) => useCountUp(v, { reduced: false, duration: 500 }), {
      initialProps: { v: 7 },
    });
    // Same value again → no new frame scheduled, display holds.
    rerender({ v: 7 });
    expect(result.current).toBe(7);
    expect(driver.frameCount).toBe(0);
  });
});
