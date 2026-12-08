/** Render quality profiles (design/tokens.yaml `quality`) and viewport frame-time measurement. */
import { QUALITY, type QualityProfile } from "../styles/tokens";

export type { QualityProfile };
export const QUALITY_PROFILES = Object.keys(QUALITY) as QualityProfile[];

/** The profile named by `value`, or Balanced (the default) when it is missing or unknown. */
export function qualityProfile(value: string | null | undefined): QualityProfile {
  return value && value in QUALITY ? (value as QualityProfile) : "balanced";
}

/** Device pixel ratio capped by the profile, so Performance never renders above 1×. */
export function pixelRatio(profile: QualityProfile, device: number): number {
  return Math.min(Math.max(device, 1), QUALITY[profile].pixelRatio);
}

export interface FrameSummary {
  /** Mean CPU time of one viewport draw call, ms. */
  drawMs: number;
  /** 95th percentile of the same, ms. */
  drawP95Ms: number;
  /** Mean interval between drawn frames, ms (1000 / fps). */
  intervalMs: number;
}

/** Rolling window of draw costs and frame intervals. */
export class FrameTimer {
  private readonly draw: Float64Array;
  private readonly interval: Float64Array;
  private count = 0;
  private next = 0;

  constructor(readonly size = 120) {
    this.draw = new Float64Array(size);
    this.interval = new Float64Array(size);
  }

  add(drawMs: number, intervalMs: number): void {
    this.draw[this.next] = drawMs;
    this.interval[this.next] = intervalMs;
    this.next = (this.next + 1) % this.size;
    this.count = Math.min(this.count + 1, this.size);
  }

  summary(): FrameSummary | null {
    if (this.count === 0) return null;
    const n = this.count;
    const draw = this.draw.slice(0, n).sort();
    const interval = this.interval.subarray(0, n);
    return {
      drawMs: draw.reduce((s, v) => s + v, 0) / n,
      drawP95Ms: draw[Math.min(n - 1, Math.floor(n * 0.95))]!,
      intervalMs: interval.reduce((s, v) => s + v, 0) / n,
    };
  }
}

/** Latest summary of the most recently drawn viewport, read by the Studio diagnostics readout. */
export const viewportStats: { summary: FrameSummary | null; profile: QualityProfile } = {
  summary: null,
  profile: "balanced",
};
