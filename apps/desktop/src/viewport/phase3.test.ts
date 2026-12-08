import { describe, expect, it } from "vitest";
import { Group, Vector3 } from "three";
import type { PoseLandmarks3D } from "@contracts";
import { MotionRibbon, TRAIL_SPEED } from "./MotionRibbon";
import { appendTrailSample, type TrailSample } from "./visualization";
import { ImuMarkers, segmentFromSensor } from "./ImuMarkers";
import { allRays, TriangulationRays } from "./TriangulationRays";
const none = { profiles: [], cameras: [] };

type Triangulated = Extract<PoseLandmarks3D, { kind: "triangulated" }>;
const landmarks = (diagnostics: boolean): Triangulated => ({
  kind: "triangulated", t_us: 0, frame: { type: "world" }, origin: "simulated", schema_id: "s",
  calibration_refs: [],
  points: [{
    m: [0, 1, 0], sigma_m: 0.01, views: 1, reprojection_error_px: 2, confidence: 0.9,
    used_views: ["A"], rejected_views: ["B"],
    view_diagnostics: diagnostics ? [
      // Ray along -Z from (0.02, 1, 2): passes 2 cm beside the landmark.
      { device_id: "A", observed_px: [0, 0], projected_px: [0, 0], error_px: 2, ray_origin_m: [0.02, 1, 2], ray_direction: [0, 0, -1], used: true },
      { device_id: "B", observed_px: [0, 0], projected_px: null, error_px: null, ray_origin_m: [2, 1, 0], ray_direction: [-1, 0, 0], used: false },
    ] : null,
  }, null],
} as Triangulated);

describe("triangulation rays", () => {
  it("draws the engine's rays to their closest approach and the residual to the landmark", () => {
    const rays = allRays(landmarks(true), new Map(), none);
    expect(rays).toHaveLength(2);
    expect(rays[0]!.nearest).toEqual([0.02, 1, 0]);
    expect(rays[0]!.status).toBe("Used");
    expect(rays[1]!.status).toBe("Rejected");
  });

  it("draws nothing without diagnostics or compatible calibrated previews", () => {
    expect(allRays(landmarks(false), new Map(), none)).toEqual([]);
    const overlay = new TriangulationRays();
    expect(overlay.update([])).toBe(0);
    expect(overlay.root.visible).toBe(false);
    expect(overlay.update(allRays(landmarks(true), new Map(), none))).toBe(2);
    expect(overlay.root.geometry.drawRange.count).toBe(8); // 2 rays + 2 residuals, 2 vertices each
    // The GPU buffer holds the first ray: camera centre, then its closest point to the landmark.
    expect(Array.from(overlay.root.geometry.getAttribute("position").array.slice(0, 6))).toEqual(
      [0.02, 1, 2, 0.02, 1, 0].map(Math.fround),
    );
    overlay.dispose();
  });
});

describe("IMU markers", () => {
  it("follows the assigned segment and hides when it is not drawn", () => {
    const markers = new ImuMarkers();
    markers.set([{ id: "T1", segment: "pelvis", tracking: true, mounting: null }, { id: "T2", segment: "head", tracking: false, mounting: null }]);
    const pelvis = new Group();
    pelvis.position.set(0, 0.9, 0);
    markers.update((id) => (id === "pelvis" ? pelvis : null));
    const [a, b] = markers.root.children;
    expect(a!.visible).toBe(true);
    expect(a!.position.y).toBe(0.9);
    expect(b!.visible).toBe(false);
    markers.update(null);
    expect(markers.root.visible).toBe(false);
    markers.dispose();
  });

  it("turns a calibrated sensor by its mounting rotation and drops the uncalibrated outline", () => {
    const profile = { kind: "mounting", state: "valid", device_id: "T1", segment_id: "pelvis",
      data: { q_sensor_from_segment: [0, 0, Math.SQRT1_2, Math.SQRT1_2] } };
    const profiles = [profile] as unknown as Parameters<typeof segmentFromSensor>[0];
    const mounting = segmentFromSensor(profiles, "T1", "pelvis");
    expect(mounting).toEqual([-0, -0, -Math.SQRT1_2, Math.SQRT1_2]);
    expect(segmentFromSensor(profiles, "T1", "head")).toBeNull();
    const markers = new ImuMarkers();
    markers.set([{ id: "T1", segment: "pelvis", tracking: true, mounting }]);
    const pelvis = new Group();
    markers.update(() => pelvis);
    const box = markers.root.children[0]!;
    // Segment at identity, so the box carries q_segment_from_sensor: -90° about Z.
    expect(new Vector3(1, 0, 0).applyQuaternion(box.quaternion).y).toBeCloseTo(-1);
    expect(box.children[0]!.visible).toBe(false);
    markers.dispose();
  });
});

describe("trail sampling", () => {
  it("keeps samples at least the spacing apart while the head stays current", () => {
    const history: TrailSample[] = [];
    for (let i = 0; i <= 10; i++) appendTrailSample(history, new Vector3(i, 0, 0), i * 0.01, i, 0.025, 100);
    // 0.00, 0.03, 0.06, 0.09 kept; the head moved to the newest sample at 0.10.
    expect(history.map((h) => Math.round(h.t * 100))).toEqual([0, 3, 6, 9, 10]);
    expect(history.at(-1)!.p.x).toBe(10);
    expect(history.at(-1)!.speed).toBe(10);
  });

  it("drops the oldest samples beyond capacity", () => {
    const history: TrailSample[] = [];
    for (let i = 0; i < 10; i++) appendTrailSample(history, new Vector3(), i, 0, 0, 4);
    expect(history.map((h) => h.t)).toEqual([6, 7, 8, 9]);
  });

  it("builds a connected ribbon with bounded speed colors and age-based opacity", () => {
    const ribbon = new MotionRibbon(4);
    const windowEnd = 1.5;
    ribbon.update([
      { p: new Vector3(0, 0, 0), t: 0, speed: 0 },
      { p: new Vector3(1, 1, 0), t: 0.75, speed: TRAIL_SPEED.maxMps / 2 },
      { p: new Vector3(1, 2, 0), t: windowEnd, speed: TRAIL_SPEED.maxMps * 2 },
    ], windowEnd);
    const styles = ribbon.geometry.getAttribute("trailStyle");
    expect(ribbon.visible).toBe(true);
    expect(ribbon.geometry.drawRange.count).toBe(12);
    expect([styles.getX(0), styles.getX(2), styles.getX(4)]).toEqual([0, 0.5, 1]);
    expect(styles.getY(0)).toBe(0);
    expect(styles.getY(2)).toBeLessThan(styles.getY(4));
    ribbon.update([], windowEnd);
    expect(ribbon.visible).toBe(false);
    ribbon.geometry.dispose();
    ribbon.material.dispose();
  });
});
