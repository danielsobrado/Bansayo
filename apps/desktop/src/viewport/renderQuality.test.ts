import { describe, expect, it } from "vitest";
import { FrameTimer, pixelRatio, qualityProfile } from "./renderQuality";

describe("render quality", () => {
  it("defaults to balanced for missing or unknown profiles", () => {
    expect(qualityProfile(undefined)).toBe("balanced");
    expect(qualityProfile("ultra")).toBe("balanced");
    expect(qualityProfile("performance")).toBe("performance");
  });

  it("caps the device pixel ratio by profile", () => {
    expect(pixelRatio("performance", 2)).toBe(1);
    expect(pixelRatio("balanced", 2)).toBe(1.5);
    expect(pixelRatio("high", 3)).toBe(2);
    expect(pixelRatio("high", 1)).toBe(1);
  });
});

describe("FrameTimer", () => {
  it("reports nothing before the first frame", () => {
    expect(new FrameTimer(4).summary()).toBeNull();
  });

  it("averages a rolling window and reports the 95th percentile", () => {
    const timer = new FrameTimer(4);
    for (const ms of [100, 1, 2, 3, 4]) timer.add(ms, 16);
    // The 100 ms frame has rolled out of the 4-frame window.
    expect(timer.summary()).toEqual({ drawMs: 2.5, drawMedianMs: 2, drawP95Ms: 4, intervalMs: 16 });
  });
});
