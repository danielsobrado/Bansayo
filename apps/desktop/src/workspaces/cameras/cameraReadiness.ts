import type { DeviceStatus, PoseLandmarks2D } from "@contracts";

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
    return { id: descriptor.id, physical, live, identity, sizeMatches, calibrated, usable,
      timing: runtime?.timing ?? null, inference: runtime?.inference_hz ?? null,
      dropped: camera.stream.dropped, replaced: runtime?.replaced_frames ?? null,
      tUs: frame && Number.isFinite(frame.frame_meta.t_us) && live ? frame.frame_meta.t_us : null,
      timeQuality: frame?.frame_meta.time_quality ?? null, detected: frame?.points.filter(Boolean).length ?? 0,
      total: frame?.points.length ?? 0, schema: frame?.schema_id ?? null };
  });
  const timestamps = rows.flatMap(row => row.tUs === null ? [] : [row.tUs]);
  const ready = rows.filter(row => row.usable);
  const compatible = ready.length >= 2 && ready.every(row => row.schema === ready[0]?.schema && row.total === ready[0]?.total);
  return { rows, compatible, usable: ready.length,
    skewMs: timestamps.length < 2 ? null : (Math.max(...timestamps) - Math.min(...timestamps)) / 1000 };
}
