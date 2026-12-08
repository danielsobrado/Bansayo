/**
 * Camera-to-landmark rays and their residuals for every reconstructed landmark (engine/viewRays):
 * the observed ray from the camera centre to its closest approach to the landmark (used views
 * steel, rejected red, others grey), then the residual from there to the landmark (orange).
 */
import { BufferAttribute, BufferGeometry, Color, LineBasicMaterial, LineSegments } from "three";
import type { PoseLandmarks2D } from "@contracts";
import type { Vec3 } from "../lib/quat";
import type { TriangulatedLandmarks } from "../engine/stores";
import { landmarkRays, type RayContext, type ViewRay } from "../engine/viewRays";
import { VIZ } from "../styles/tokens";

/** Every view ray of every reconstructed landmark. */
export function allRays(
  data: TriangulatedLandmarks, images: ReadonlyMap<string, PoseLandmarks2D>, ctx: RayContext,
): ViewRay[] {
  return data.points.flatMap((_, i) => landmarkRays(data, i, images, ctx).rays);
}

const MAX_SEGMENTS = 1024;
const RAY_ALPHA = 0.35;
const RESIDUAL_ALPHA = 0.95;

export class TriangulationRays {
  readonly root: LineSegments<BufferGeometry, LineBasicMaterial>;
  private readonly positions = new Float32Array(MAX_SEGMENTS * 6);
  private readonly colors = new Float32Array(MAX_SEGMENTS * 8);
  private readonly used = new Color(VIZ.optical);
  private readonly rejected = new Color(VIZ.invalid);
  private readonly other = new Color(VIZ.unavailable);
  private readonly residual = new Color(VIZ.error1);

  constructor() {
    const geometry = new BufferGeometry();
    // BufferAttribute shares the arrays written in update(); Float32BufferAttribute would copy them.
    geometry.setAttribute("position", new BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new BufferAttribute(this.colors, 4));
    this.root = new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
    this.root.frustumCulled = false;
    this.root.visible = false;
    this.root.name = "triangulation-rays";
  }

  /** Draws these rays; an empty list hides the overlay. Returns the number of views drawn. */
  update(rays: readonly ViewRay[]): number {
    let n = 0;
    const put = (a: Vec3, b: Vec3, color: Color, alpha: number) => {
      if (n >= MAX_SEGMENTS) return; // shortcut: extra views are dropped; raise MAX_SEGMENTS if schemas grow
      this.positions.set(a, n * 6);
      this.positions.set(b, n * 6 + 3);
      for (const k of [0, 4]) {
        this.colors[n * 8 + k] = color.r;
        this.colors[n * 8 + k + 1] = color.g;
        this.colors[n * 8 + k + 2] = color.b;
        this.colors[n * 8 + k + 3] = alpha;
      }
      n++;
    };
    for (const r of rays) {
      put(r.origin, r.nearest, r.status === "Used" ? this.used : r.status === "Rejected" ? this.rejected : this.other, RAY_ALPHA);
      put(r.nearest, r.landmark, this.residual, RESIDUAL_ALPHA);
    }
    const geometry = this.root.geometry;
    geometry.setDrawRange(0, n * 2);
    geometry.getAttribute("position").needsUpdate = true;
    geometry.getAttribute("color").needsUpdate = true;
    this.root.visible = n > 0;
    return rays.length;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.geometry.dispose();
    this.root.material.dispose();
  }
}
