/**
 * Camera rays behind each triangulated landmark, for the 3D views and the optical laboratory.
 * Prefers the engine's exact solver views (`view_diagnostics`). Without them it rebuilds each ray
 * from that camera's fresh 2D detection and its calibrated intrinsics, only when the preview is
 * compatible (same schema and image size, within MAX_SKEW_US). The segment from a ray's closest
 * approach to the landmark shows geometric disagreement, not ground truth.
 */
import type { PoseLandmarks2D, SystemState } from "@contracts";
import type { Vec3 } from "../lib/quat";
import { imageRay, nearestOnRay, projectWorld } from "../workspaces/devices/lab/opticalMath";
import { calibratedCameras, intrinsics, roomOf, type CameraPose } from "./cameraCalibration";
import type { TriangulatedLandmarks } from "./stores";

export const MAX_SKEW_US = 40_000;
type Profile = SystemState["calibration"][number];

export interface ViewRay {
  id: string;
  origin: Vec3;
  /** Closest point on the observed ray to the landmark. */
  nearest: Vec3;
  landmark: Vec3;
  status: "Used" | "Rejected" | "Other";
  /** Preview timestamp offset, ms; null for exact solver views. */
  skewMs: number | null;
  /** Reprojection residual, px; null when not projectable. */
  errorPx: number | null;
}

export interface RayContext {
  profiles: Profile[];
  cameras: CameraPose[];
}

/** Valid calibration profiles this reconstruction used, and their cameras in the active room. */
export function rayContext(state: SystemState | null, data: TriangulatedLandmarks | null): RayContext {
  const room = state?.active_room ?? null;
  const profiles = (state?.calibration ?? []).filter((p) => p.state === "valid" &&
    !!data?.calibration_refs.includes(p.id) &&
    (p.kind !== "camera_extrinsics" || roomOf(p) === room));
  return { profiles, cameras: calibratedCameras(profiles, room) };
}

/** Rays for landmark `index`; `exact` says they are the engine's own solver views. */
export function landmarkRays(
  data: TriangulatedLandmarks, index: number, images: ReadonlyMap<string, PoseLandmarks2D>, ctx: RayContext,
): { rays: ViewRay[]; exact: boolean } {
  const point = data.points[index];
  if (!point) return { rays: [], exact: false };
  const exact = point.view_diagnostics;
  if (exact) {
    return {
      exact: true,
      rays: exact.map((view) => ({
        id: view.device_id,
        origin: view.ray_origin_m,
        nearest: nearestOnRay(view.ray_origin_m, view.ray_direction, point.m),
        landmark: point.m,
        status: view.used ? "Used" : "Rejected",
        skewMs: null,
        errorPx: view.error_px,
      })),
    };
  }
  const rays: ViewRay[] = [];
  for (const camera of ctx.cameras) {
    const image = images.get(camera.id);
    const observed = image?.points[index];
    const profile = ctx.profiles.find((p) => p.device_id === camera.id && p.kind === "camera_intrinsics");
    const k = intrinsics(profile?.data);
    if (!image || !observed || observed.confidence <= 0 || !k || image.schema_id !== data.schema_id ||
      image.points.length !== data.points.length ||
      image.frame_meta.image_size_px.some((v, j) => v !== k.image_size_px[j])) continue;
    const skew = Math.abs(image.frame_meta.t_us - data.t_us);
    if (skew > MAX_SKEW_US) continue;
    const px: [number, number] = [observed.x_px, observed.y_px];
    const direction = imageRay(px, camera, k);
    const projected = projectWorld(point.m, camera, k);
    if (!direction || !projected) continue;
    rays.push({
      id: camera.id,
      origin: camera.t,
      nearest: nearestOnRay(camera.t, direction, point.m),
      landmark: point.m,
      status: point.used_views.includes(camera.id) ? "Used" : point.rejected_views.includes(camera.id) ? "Rejected" : "Other",
      skewMs: skew / 1000,
      errorPx: Math.hypot(px[0] - projected[0], px[1] - projected[1]),
    });
  }
  return { rays, exact: false };
}
