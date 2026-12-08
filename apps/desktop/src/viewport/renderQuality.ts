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
  /** Median and 95th percentile of the same, ms. */
  drawMedianMs: number;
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
      drawMedianMs: draw[Math.floor((n - 1) / 2)]!,
      drawP95Ms: draw[Math.min(n - 1, Math.floor(n * 0.95))]!,
      intervalMs: interval.reduce((s, v) => s + v, 0) / n,
    };
  }
}

/**
 * GPU time of the viewport's draw calls (EXT_disjoint_timer_query_webgl2). Results arrive a few
 * frames late; a disjoint event (clock change, context loss) discards the queries in flight.
 * The median is reported: with vsync off, single samples that waited on the compositor reach
 * tens of ms and would swamp a mean. `medianMs` is null when the extension is missing (most browsers hide it) or before any result.
 */
export class GpuTimer {
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly pending: WebGLQuery[] = [];
  private readonly samples = new FrameTimer();
  private query: WebGLQuery | null = null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  }

  get supported(): boolean {
    return this.ext !== null;
  }

  begin(): void {
    if (!this.ext || this.pending.length > 8) return; // shortcut: skips frames when results lag
    this.query = this.gl.createQuery();
    if (this.query) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.query);
  }

  end(): void {
    if (!this.ext || !this.query) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.query);
    this.query = null;
    const disjoint = this.gl.getParameter(this.ext.GPU_DISJOINT_EXT) as boolean;
    while (this.pending.length) {
      const q = this.pending[0]!;
      if (!disjoint && !this.gl.getQueryParameter(q, this.gl.QUERY_RESULT_AVAILABLE)) break;
      if (!disjoint) this.samples.add((this.gl.getQueryParameter(q, this.gl.QUERY_RESULT) as number) / 1e6, 0);
      this.gl.deleteQuery(q);
      this.pending.shift();
    }
  }

  medianMs(): number | null {
    return this.samples.summary()?.drawMedianMs ?? null;
  }

  dispose(): void {
    for (const q of this.pending.splice(0)) this.gl.deleteQuery(q);
  }
}

/** Latest summary of the most recently drawn viewport, read by the Studio diagnostics readout. */
export const viewportStats: {
  summary: FrameSummary | null;
  profile: QualityProfile;
  /** Median GPU ms per draw; null when not measurable (`gpuSupported` says why). */
  gpuMs: number | null;
  gpuSupported: boolean;
} = {
  summary: null,
  profile: "balanced",
  gpuMs: null,
  gpuSupported: false,
};
