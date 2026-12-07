/**
 * Triangulated landmarks for one `LandmarkSchema`: a marker per landmark and the schema edges as
 * bones. Built once, then updated in place from `landmarks3dStore`: no allocation per frame.
 */
import {
  BackSide,
  Color,
  Group,
  type InterleavedBufferAttribute,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { bodyColor } from "../lib/bodyColors";
import type { LandmarkSchema } from "@contracts";
import { HIGH_REPROJECTION_PX } from "../engine/readouts";
import { landmarks3dStore, STALE_FRAME_MS, type TriangulatedLandmarks } from "../engine/stores";
import type { Palette } from "./palette";
import { reprojectionColor } from "./visualization";

const MARKER_M = 0.024 * 0.65;
/** Invisible, larger sphere so small markers are easy to click. */
const PICK_M = 0.06;
const OUTLINE_SCALE = 1.7;
const ERROR_MARK_M = 0.055;
const MIN_OPACITY = 0.25;
const MIN_SIZE = 0.6;

export class LandmarkRig {
  readonly root = new Group();
  /** Pick proxies share the explorer's landmark targets. */
  readonly pickables: Mesh[] = [];
  private readonly nodes: Group[] = [];
  private readonly markers: Mesh[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly errorMarks: Mesh[] = [];
  private readonly outlines: Mesh[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly regionColors: Color[];
  private readonly bones: LineSegments2;
  private lastSet: TriangulatedLandmarks | null = null;
  private lastHeatmap = false;
  private readonly meshPoints = new Map<string, Vector3>();
  private readonly outlineMaterial: MeshStandardMaterial;
  private readonly errorMaterial: MeshBasicMaterial;
  private readonly disposables: { dispose(): void }[] = [];
  private selected = -1;
  private readonly index: Map<string, number>;

  constructor(
    private readonly schema: LandmarkSchema,
    palette: Palette,
  ) {
    const sphere = new SphereGeometry(1, 12, 6);
    const octahedron = new OctahedronGeometry(ERROR_MARK_M);
    const outlineMaterial = this.outlineMaterial = new MeshStandardMaterial({
      color: palette.accent,
      side: BackSide,
      roughness: 1,
      metalness: 0,
    });
    const errorMaterial = this.errorMaterial = new MeshBasicMaterial({
      color: palette.degraded,
      wireframe: true,
    });
    const pickMaterial = new MeshBasicMaterial({ visible: false });
    this.disposables.push(
      sphere,
      octahedron,
      outlineMaterial,
      errorMaterial,
      pickMaterial,
    );
    schema.names.forEach((name, i) => {
      const node = new Group();
      node.name = name;
      node.visible = false;
      const material = new MeshStandardMaterial({
        color: bodyColor(name),
        roughness: 0.85,
        metalness: 0,
        transparent: true,
      });
      this.disposables.push(material);
      const marker = new Mesh(sphere, material);
      const outline = new Mesh(sphere, outlineMaterial);
      outline.scale.setScalar(MARKER_M * OUTLINE_SCALE);
      outline.visible = false;
      const errorMark = new Mesh(octahedron, errorMaterial);
      const pick = new Mesh(sphere, pickMaterial);
      pick.scale.setScalar(PICK_M);
      pick.userData.selection = { kind: "landmark", index: i };
      node.add(marker, outline, errorMark, pick);
      this.root.add(node);
      this.nodes.push(node);
      this.markers.push(marker);
      this.materials.push(material);
      this.outlines.push(outline);
      this.errorMarks.push(errorMark);
      this.pickables.push(pick);
    });
    this.positions = new Float32Array(schema.edges.length * 6);
    this.colors = new Float32Array(this.positions.length);
    this.regionColors = schema.names.map((name) => new Color(bodyColor(name)));
    const geometry = new LineSegmentsGeometry().setPositions(this.positions).setColors(this.colors);
    const boneMaterial = new LineMaterial({ vertexColors: true, linewidth: 1.6, alphaToCoverage: true });
    this.bones = new LineSegments2(geometry, boneMaterial);
    this.bones.frustumCulled = false; // positions change every frame; the bounds would go stale
    this.root.add(this.bones);
    this.disposables.push(geometry, boneMaterial);
    this.index = new Map(schema.names.map((name, i) => [name, i]));
  }

  /** Latest reconstructed position of a named landmark (world metres), or null. */
  point(name: string): Vector3 | null {
    const node = this.nodes[this.index.get(name) ?? -1];
    return this.root.visible && node?.visible ? node.position : null;
  }

  avatarPoint(name: string): Vector3 | null {
    if (this.schema.id === "coco17.body") return this.meshPoints.get(name) ?? null;
    return this.reliablePoint(name);
  }

  setPalette(palette: Palette): void {
    this.outlineMaterial.color.copy(palette.accent);
    this.errorMaterial.color.copy(palette.degraded);
  }

  /** Draws the latest set if it is fresh and matches the schema; otherwise hides everything. */
  update(now: number, heatmap = false): void {
    const set = landmarks3dStore.landmarks;
    const live =
      set !== null &&
      set.schema_id === this.schema.id &&
      now - landmarks3dStore.receivedAt <= STALE_FRAME_MS;
    this.root.visible = live;
    if (!live || (set === this.lastSet && heatmap === this.lastHeatmap)) return;
    this.lastSet = set;
    this.lastHeatmap = heatmap;
    for (let i = 0; i < this.nodes.length; i++) {
      const p = set.points[i];
      const node = this.nodes[i]!;
      node.visible = !!p;
      if (!p) continue;
      node.position.set(p.m[0], p.m[1], p.m[2]);
      const c = Math.min(1, Math.max(0, p.confidence));
      const material = this.materials[i]!;
      if (heatmap) reprojectionColor(p.reprojection_error_px, material.color);
      else material.color.copy(this.regionColors[i]!);
      material.opacity = heatmap ? 1 : MIN_OPACITY + (1 - MIN_OPACITY) * c;
      this.markers[i]!.scale.setScalar(MARKER_M * (heatmap ? 1 : MIN_SIZE + (1 - MIN_SIZE) * c));
      this.errorMarks[i]!.visible = !heatmap && p.reprojection_error_px > HIGH_REPROJECTION_PX;
    }
    let count = 0;
    for (const [from, to] of this.schema.edges) {
      const a = set.points[from], b = set.points[to];
      if (!a || !b) continue;
      const offset = count++ * 6;
      this.positions.set(a.m, offset);
      this.positions.set(b.m, offset + 3);
      (heatmap ? this.materials[from]!.color : this.regionColors[to]!).toArray(this.colors, offset);
      (heatmap ? this.materials[to]!.color : this.regionColors[to]!).toArray(this.colors, offset + 3);
    }
    const geometry = this.bones.geometry;
    geometry.instanceCount = count;
    (geometry.getAttribute("instanceStart") as InterleavedBufferAttribute).data.needsUpdate = true;
    (geometry.getAttribute("instanceColorStart") as InterleavedBufferAttribute).data.needsUpdate = true;
    if (this.schema.id === "coco17.body") this.mapCocoBody();
  }

  private reliablePoint(name: string): Vector3 | null {
    const p = this.lastSet?.points[this.index.get(name) ?? -1];
    // The engine's optical fit applies the same confidence floor.
    return p && p.confidence >= 0.3 ? this.point(name) : null;
  }

  private mapCocoBody(): void {
    const points = this.meshPoints;
    points.clear();
    for (const side of ["left", "right"]) {
      for (const [target, source] of Object.entries({
        upper_arm: "shoulder", forearm: "elbow", hand: "wrist", thigh: "hip", shin: "knee", foot: "ankle",
      })) {
        const point = this.reliablePoint(`${side}_${source}`);
        if (point) points.set(`${side}_${target}`, point);
      }
    }
    const midpoint = (left: Vector3 | null | undefined, right: Vector3 | null | undefined) =>
      left && right ? left.clone().lerp(right, 0.5) : null;
    const pelvis = midpoint(points.get("left_thigh"), points.get("right_thigh"));
    const neck = midpoint(points.get("left_upper_arm"), points.get("right_upper_arm"));
    const head = midpoint(this.reliablePoint("left_ear"), this.reliablePoint("right_ear"));
    if (!pelvis || !neck || !head) return;
    points.set("pelvis", pelvis);
    points.set("neck", neck);
    points.set("head", head);
    // COCO-17 measures hips and shoulders. These intermediate points only shape the silhouette.
    points.set("spine", pelvis.clone().lerp(neck, 0.35));
    points.set("chest", pelvis.clone().lerp(neck, 0.75));
    for (const side of ["left", "right"]) {
      points.set(`${side}_clavicle`, neck.clone().lerp(points.get(`${side}_upper_arm`)!, 0.35));
    }
  }

  setSelected(index: number): void {
    if (index === this.selected) return;
    const prev = this.outlines[this.selected];
    if (prev) prev.visible = false;
    this.selected = index;
    const next = this.outlines[index];
    if (next) next.visible = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }
}
