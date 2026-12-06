import type { DeviceStatus, PoseLandmarks2D } from "@contracts";

const EDGE_MARGIN = 0.05;

export function cameraReadiness(cameras: readonly DeviceStatus[], frames: ReadonlyMap<string, PoseLandmarks2D>) {
  const rows = cameras.map(camera => {
    const { descriptor, camera_runtime: runtime } = camera;
    const frame = frames.get(descriptor.id);
    const physical = descriptor.origin === "live";
    const live = camera.state === "tracking" || camera.state === "degraded";
    const identity = !physical || (runtime?.identity != null && runtime.identity_confirmed);
    const resolution = descriptor.camera?.resolution_px;
    const sizeMatches = !!frame && !!resolution &&
      frame.frame_meta.image_size_px.every((n, i) => n === resolution[i]);
    const calibrated = (["camera_intrinsics", "camera_extrinsics"] as const).every(kind =>
      camera.calibration.some(entry => entry.kind === kind && entry.state === "valid"));
    const usable = live && identity && sizeMatches && calibrated;
    const points = frame?.points ?? [];
    const inside = points.map((point, index) => point && resolution &&
      point.x_px >= 0 && point.x_px <= resolution[0] && point.y_px >= 0 && point.y_px <= resolution[1] ? index : -1)
      .filter(index => index >= 0);
    const edge = points.filter(point => point && resolution &&
      (point.x_px < resolution[0] * EDGE_MARGIN || point.x_px > resolution[0] * (1 - EDGE_MARGIN) ||
       point.y_px < resolution[1] * EDGE_MARGIN || point.y_px > resolution[1] * (1 - EDGE_MARGIN))).length;
    const requested = descriptor.nominal_rate_hz ?? null;
    const actual = runtime?.timing?.measured_fps ?? null;
    return { id: descriptor.id, physical, live, identity, sizeMatches, calibrated, usable,
      timing: runtime?.timing ?? null, inference: runtime?.inference_hz ?? null,
      dropped: camera.stream.dropped, replaced: runtime?.replaced_frames ?? null,
      tUs: frame && Number.isFinite(frame.frame_meta.t_us) && live ? frame.frame_meta.t_us : null,
      timeQuality: frame?.frame_meta.time_quality ?? null, detected: frame?.points.filter(Boolean).length ?? 0,
      total: points.length, schema: frame?.schema_id ?? null, inside, edge,
      requested, actual, rateRatio: requested && actual !== null ? actual / requested : null };
  });
  const timestamps = rows.flatMap(row => row.tUs === null ? [] : [row.tUs]);
  const ready = rows.filter(row => row.usable);
  const compatible = ready.length >= 2 && ready.every(row => row.schema === ready[0]?.schema && row.total === ready[0]?.total);
  const common = compatible ? ready[0]!.inside.filter(index => ready.every(row => row.inside.includes(index))).length : null;
  return { rows, compatible, common, usable: ready.length,
    skewMs: timestamps.length < 2 ? null : (Math.max(...timestamps) - Math.min(...timestamps)) / 1000 };
}
