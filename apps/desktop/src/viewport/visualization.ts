import { Color, type Vector3 } from "three";
import type { SegmentPose } from "@contracts";
import { HIGH_REPROJECTION_PX } from "../engine/readouts";
import type { FrameMessage } from "../engine/stores";
import { BODY_COLORS } from "../lib/bodyColors";
import { RENDER, VIZ } from "../styles/tokens";

export const VISUALIZATION_MODES = {
  anatomical: "Anatomical",
  confidence: "Confidence",
  fusion: "Sensor fusion",
  reprojection: "Reprojection error",
  biomechanics: "Biomechanics",
} as const;
export type VisualizationMode = keyof typeof VISUALIZATION_MODES;
export type JointRange = { min: number; max: number };
export type JointRanges = Readonly<Record<string, JointRange>>;
export const NO_JOINT_RANGES: JointRanges = {};
export const DEFAULT_MESH_OPACITY = 100;
export const DIAGNOSTIC_MESH_OPACITY = 30;

const CONFIDENCE = { high: VIZ.confidenceHigh, medium: VIZ.confidenceMedium, low: VIZ.confidenceLow, unknown: VIZ.confidenceUnknown };
const FUSION = { optical: VIZ.optical, imu: VIZ.imu, fused: VIZ.fused, inferred: VIZ.unavailable, prediction: VIZ.predicted };
const HEAT = [VIZ.error0, VIZ.error1, VIZ.error2] as const;
const HEAT_COLORS = HEAT.map((hex) => new Color(hex));
export const REPROJECTION_MAX_PX = HIGH_REPROJECTION_PX * 2;
export const PREDICTION_MS = 50;
export const BIOMECHANICS = { pose: VIZ.reference, angle: VIZ.annotation, axis: VIZ.optical, outside: VIZ.invalid };

export const LEGENDS = {
  anatomical: [
    [BODY_COLORS.torso, "Head & torso"], [BODY_COLORS.leftArm, "Left side"], [BODY_COLORS.rightArm, "Right side"],
  ],
  confidence: [
    [CONFIDENCE.high, "High ≥ 80%"], [CONFIDENCE.medium, "Moderate ≥ 50%"],
    [CONFIDENCE.low, "Low < 50%"], [CONFIDENCE.unknown, "Unknown"],
  ],
  fusion: [
    [FUSION.optical, "Optical"], [FUSION.imu, "IMU"], [FUSION.fused, "Fused"],
    [FUSION.inferred, "Inferred / unknown"], [FUSION.prediction, `Predicted +${PREDICTION_MS} ms`],
  ],
  reprojection: [],
  biomechanics: [[BIOMECHANICS.angle, "Joint angle"], [BIOMECHANICS.axis, "Movement axis"], [BIOMECHANICS.outside, "Outside display range"]],
} as const;

export const REPROJECTION_GRADIENT = `linear-gradient(90deg in srgb-linear, ${HEAT.join(", ")})`;
export const PREDICTION_COLOR = FUSION.prediction;

function observed(s: SegmentPose): boolean {
  return s.provenance === "measured" || s.provenance === "derived";
}

export function confidenceColor(confidence: number | null): string {
  if (confidence === null) return CONFIDENCE.unknown;
  if (confidence >= 0.8) return CONFIDENCE.high;
  return confidence >= 0.5 ? CONFIDENCE.medium : CONFIDENCE.low;
}

/**
 * Opacity for a segment's reported confidence in Confidence mode, so low confidence reads by
 * transparency as well as hue. Unknown confidence stays opaque: it is shown by its own colour,
 * never assigned an invented value.
 */
export function confidenceOpacity(confidence: number | null): number {
  if (confidence === null || !Number.isFinite(confidence)) return 1;
  const min = RENDER.confidenceMinOpacity;
  return Math.round((min + (1 - min) * Math.min(1, Math.max(0, confidence))) * 100) / 100;
}

/**
 * Trail alpha for a sample `ageS` seconds old: full trail opacity for the newest sample, easing to
 * zero at the end of the window so older motion recedes without a hard cut.
 */
export function trailAlpha(ageS: number, windowS: number = RENDER.trailSeconds): number {
  const t = Math.min(1, Math.max(0, ageS / windowS));
  return RENDER.trailOpacity * (1 - t) * (1 - t);
}

export type TrailSample = { p: Vector3; t: number; speed: number };

/**
 * Adds a trail sample, keeping stored samples at least `spacing` seconds apart: within the
 * spacing the newest sample moves to `p` instead, so the trail head stays current.
 */
export function appendTrailSample(
  history: TrailSample[], p: Vector3, t: number, speed: number, spacing: number, capacity: number,
): void {
  const head = history.at(-1);
  const prior = history.at(-2);
  // The head is provisional until it is `spacing` past the last kept sample.
  if (head && prior && head.t - prior.t < spacing) {
    head.p.copy(p);
    head.t = t;
    head.speed = speed;
  } else history.push({ p: p.clone(), t, speed });
  if (history.length > capacity) history.shift();
}

export function fusionColor(s: SegmentPose): string {
  if (!observed(s)) return FUSION.inferred;
  switch (s.method) {
    case "imu_optical_fused": return FUSION.fused;
    case "imu_mounted":
    case "imu_gyro": return FUSION.imu;
    case "marker_cluster":
    case "triangulated":
    case "skeleton_fit_axis":
    case "skeleton_fit_plane": return FUSION.optical;
    default: return FUSION.inferred;
  }
}

export function reprojectionColor(px: number, out: Color): Color {
  const t = Math.min(2, Math.max(0, px / HIGH_REPROJECTION_PX));
  const stop = t < 1 ? 0 : 1;
  return out.copy(HEAT_COLORS[stop]!).lerp(HEAT_COLORS[stop + 1]!, t - stop);
}

/** Extrapolation is scoped to the display and stops at timeline, source or tracking discontinuities. */
export function predictionFactor(frame: FrameMessage, previous: FrameMessage | null): number {
  if (!frame.pose || !previous?.pose || frame.seq !== previous.seq + 1 ||
      frame.pose.skeleton_rev !== previous.pose.skeleton_rev ||
      frame.pose.root_position_provenance !== previous.pose.root_position_provenance) return 0;
  const dtMs = (frame.t_us - previous.t_us) / 1000;
  return dtMs >= 5 && dtMs <= 100 ? PREDICTION_MS / dtMs : 0;
}

export function canPredictSegment(current: SegmentPose | undefined, previous: SegmentPose | undefined): boolean {
  return !!current && !!previous && observed(current) && observed(previous) &&
    current.method != null && current.method === previous.method &&
    (current.confidence ?? 0) >= 0.5 && (previous.confidence ?? 0) >= 0.5 &&
    current.sources.length === previous.sources.length && current.sources.every((id) => previous.sources.includes(id));
}
