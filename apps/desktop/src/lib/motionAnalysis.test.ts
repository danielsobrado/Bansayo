import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import {
  alignReference, captureReference, centerOfMass, jointAngle, kickHeight, referenceDeviation,
  type Points,
} from "./motionAnalysis";

/** Standing figure facing +Z, left side at +X. */
const STAND: Record<string, [number, number, number]> = {
  pelvis: [0, 1, 0], spine: [0, 1.15, 0], chest: [0, 1.3, 0], neck: [0, 1.5, 0], head: [0, 1.65, 0],
  left_clavicle: [0.05, 1.45, 0], left_upper_arm: [0.2, 1.45, 0], left_forearm: [0.2, 1.15, 0], left_hand: [0.2, 0.9, 0],
  right_clavicle: [-0.05, 1.45, 0], right_upper_arm: [-0.2, 1.45, 0], right_forearm: [-0.2, 1.15, 0], right_hand: [-0.2, 0.9, 0],
  left_thigh: [0.1, 0.95, 0], left_shin: [0.1, 0.5, 0], left_foot: [0.1, 0.08, 0],
  right_thigh: [-0.1, 0.95, 0], right_shin: [-0.1, 0.5, 0], right_foot: [-0.1, 0.08, 0],
};
const points = (over: Record<string, [number, number, number] | null> = {}): Points => (name) => {
  const v = name in over ? over[name] : STAND[name];
  return v ? new Vector3(...v) : null;
};

describe("motion analysis", () => {
  it("measures hinge flexion from straight and hip angle from the trunk", () => {
    expect(jointAngle(points(), "knee", "left")!.degrees).toBeCloseTo(0);
    expect(jointAngle(points(), "hip", "left")!.degrees).toBeCloseTo(0);
    // Front kick: thigh level forward, shin level forward.
    const kick = points({ left_shin: [0.1, 0.95, 0.45], left_foot: [0.1, 0.95, 0.87] });
    expect(jointAngle(kick, "hip", "left")!.degrees).toBeCloseTo(90);
    expect(jointAngle(kick, "knee", "left")!.degrees).toBeCloseTo(0);
    // Chambered knee: shin hanging down from a level thigh.
    const chamber = points({ left_shin: [0.1, 0.95, 0.45], left_foot: [0.1, 0.53, 0.45] });
    expect(jointAngle(chamber, "knee", "left")!.degrees).toBeCloseTo(90);
    expect(kickHeight(chamber, "left")).toBeCloseTo(0.53);
  });

  it("never guesses from missing points", () => {
    expect(jointAngle(points({ left_foot: null }), "knee", "left")).toBeNull();
    expect(jointAngle(points({ neck: null, chest: null }), "hip", "left")).toBeNull();
    expect(centerOfMass(points({ right_hand: null }))).toBeNull();
    expect(kickHeight(points({ left_foot: null }), "left")).toBeNull();
  });

  it("puts a symmetric standing centre of mass on the midline near the pelvis", () => {
    const com = centerOfMass(points())!;
    expect(com.x).toBeCloseTo(0);
    expect(com.y).toBeGreaterThan(0.9);
    expect(com.y).toBeLessThan(1.15);
  });

  it("aligns a reference by pelvis and hip heading", () => {
    const ref = captureReference(points())!;
    // Same pose, moved 1 m and turned 90° about +Y (left hip now at -Z).
    const turned: Points = (name) => {
      const v = STAND[name];
      return v ? new Vector3(v[2] + 1, v[1], -v[0]) : null;
    };
    const aligned = alignReference(ref, turned)!;
    expect(referenceDeviation(aligned, turned)!.mean).toBeCloseTo(0);
    const raised = (name: string) =>
      name === "left_hand" ? turned("left_hand")!.add(new Vector3(0, 0.3, 0)) : turned(name);
    const dev = referenceDeviation(aligned, raised)!;
    expect(dev.worst).toBe("left_hand");
    expect(dev.worstDistance).toBeCloseTo(0.3);
  });
});
