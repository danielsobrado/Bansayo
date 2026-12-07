import type { SegmentPose } from "@contracts";
import { Color } from "three";
import { expect, it } from "vitest";
import type { FrameMessage } from "../engine/stores";
import { canPredictSegment, confidenceColor, fusionColor, LEGENDS, predictionFactor, reprojectionColor } from "./visualization";

const segment: SegmentPose = {
  position_m: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  provenance: "derived",
  confidence: 0.8,
  method: "imu_mounted",
  sources: ["tracker"],
};
const frame: FrameMessage = {
  type: "frame", seq: 2, t_us: 20_000, origins: ["live"], joints: [],
  pose: { skeleton_rev: 1, root_position_m: [0, 0, 0], root_position_provenance: "measured", segments: [segment] },
  quality: { state: "tracking", observed_segments: 1, total_segments: 1, reasons: [] },
};

it("distinguishes confidence bands and orientation provenance", () => {
  const [high, moderate, low, unknown] = LEGENDS.confidence;
  expect([confidenceColor(0.8), confidenceColor(0.5), confidenceColor(0.49), confidenceColor(null)])
    .toEqual([high[0], moderate[0], low[0], unknown[0]]);
  const [optical, imu, fused, inferred] = LEGENDS.fusion;
  expect(fusionColor({ ...segment, method: "skeleton_fit_axis" })).toBe(optical[0]);
  expect(fusionColor(segment)).toBe(imu[0]);
  expect(fusionColor({ ...segment, method: "imu_optical_fused" })).toBe(fused[0]);
  expect(fusionColor({ ...segment, provenance: "inferred" })).toBe(inferred[0]);
  expect(fusionColor({ ...segment, method: undefined })).toBe(inferred[0]);
});

it("clamps the reprojection scale and distinguishes the midpoint from each end", () => {
  const out = new Color();
  const hex = (px: number) => reprojectionColor(px, out).getHexString();
  expect(new Set([hex(0), hex(5), hex(10)]).size).toBe(3);
  expect(hex(-1)).toBe(hex(0));
  expect(hex(15)).toBe(hex(10));
});

it("predicts through consecutive observations only", () => {
  const previous = { ...frame, seq: 1, t_us: 0 };
  expect(predictionFactor(frame, previous)).toBe(2.5);
  expect(predictionFactor({ ...frame, seq: 3 }, previous)).toBe(0);
  expect(predictionFactor({ ...frame, t_us: 500_000 }, previous)).toBe(0);
  expect(predictionFactor({ ...frame, t_us: 0 }, previous)).toBe(0);
  expect(canPredictSegment(segment, segment)).toBe(true);
  expect(canPredictSegment(segment, { ...segment, provenance: "inferred" })).toBe(false);
  expect(canPredictSegment(segment, { ...segment, sources: ["different tracker"] })).toBe(false);
});
