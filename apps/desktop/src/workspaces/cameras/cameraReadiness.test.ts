import { describe, expect, it } from "vitest";
import type { DeviceStatus, PoseLandmarks2D } from "@contracts";
import { cameraReadiness } from "./cameraReadiness";

const camera = (id: string) => ({
  descriptor: { id, origin: "live", camera: { resolution_px: [1280, 720] } },
  state: "tracking", camera_runtime: { identity: { fingerprint: id }, identity_confirmed: true },
  calibration: [{ kind: "camera_intrinsics", state: "valid" }, { kind: "camera_extrinsics", state: "valid" }],
  stream: { dropped: 0 },
}) as unknown as DeviceStatus;
const frame = (t_us: number, schema_id = "coco17.body") => ({
  frame_meta: { t_us, image_size_px: [1280, 720], time_quality: "receive_time" },
  schema_id, points: [null, { x_px: 1, y_px: 2, confidence: 1 }],
}) as unknown as PoseLandmarks2D;

describe("camera readiness", () => {
  it("reports fresh frame timestamp spread without claiming physical sync", () => {
    const r = cameraReadiness([camera("A"), camera("B")], new Map([["A", frame(1000)], ["B", frame(21000)]]));
    expect(r.compatible).toBe(true);
    expect(r.skewMs).toBe(20);
    expect(r.rows[0]?.detected).toBe(1);
    expect(r.common).toBe(1);
    expect(r.rows[0]?.edge).toBe(1);
  });
  it("rejects missing frames, invalid identity, stale calibration and mismatched schemas", () => {
    const a = camera("A"), b = camera("B");
    expect(cameraReadiness([a, b], new Map([["A", frame(1000)]])).compatible).toBe(false);
    const frames = new Map([["A", frame(1000)], ["B", frame(2000)]]);
    b.camera_runtime!.identity_confirmed = false;
    expect(cameraReadiness([a, b], frames).usable).toBe(1);
    b.camera_runtime!.identity_confirmed = true;
    b.calibration[0]!.state = "stale";
    expect(cameraReadiness([a, b], frames).usable).toBe(1);
    b.calibration[0]!.state = "valid";
    expect(cameraReadiness([a, b], new Map([["A", frame(1000)], ["B", frame(2000, "other")]])).compatible).toBe(false);
  });
});
