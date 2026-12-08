/**
 * Meshes for one skeleton revision. Built once from the `SkeletonDefinition`, then updated in
 * place from each pose: no allocation per frame.
 */
import {
  BackSide,
  Color,
  Group,
  Line,
  LineDashedMaterial,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  BufferGeometry,
} from "three";
import type { SegmentPose, SkeletonDefinition, SkeletonPose } from "@contracts";
import type { Palette } from "./palette";
import { bodyColor } from "../lib/bodyColors";
import { RENDER } from "../styles/tokens";
import { BIOMECHANICS, canPredictSegment, confidenceColor, confidenceOpacity, fusionColor, PREDICTION_COLOR, type VisualizationMode } from "./visualization";

const INFERRED_OPACITY = 0.35;
const DIM_FACTOR = 0.35;
const RADIUS_PER_LENGTH = 0.06; // thin bones leave room for the translucent body and segment axes
const RADIUS_MIN_M = 0.008;
const RADIUS_MAX_M = 0.02;
const DISTAL_TAPER = 0.7;
const JOINT_RADIUS_FACTOR = 0.85 * 0.65;
const BONE_WIDTH_FACTOR = 1.15;
const OUTLINE_SCALE = 1.45;
const CAP_STEPS = 6;
const RADIAL_SEGMENTS = 12;
const DASH_M = 0.03;

type Style = "solid-measured" | "solid-derived" | "inferred" | "hidden";

/** Unknown provenance values are drawn as inferred: never presented as better than they may be. */
function styleOf(provenance: string): Style {
  switch (provenance) {
    case "measured":
      return "solid-measured";
    case "derived":
      return "solid-derived";
    case "unavailable":
      return "hidden";
    default:
      return "inferred";
  }
}

interface MaterialPair {
  normal: MeshStandardMaterial;
  dim: MeshStandardMaterial;
}

function fill(color: Palette["derived"], opacity: number): MaterialPair {
  const make = (o: number): MeshStandardMaterial =>
    new MeshStandardMaterial({
      color,
      roughness: RENDER.roughness,
      metalness: RENDER.metalness,
      transparent: o < 1,
      opacity: o,
      depthWrite: o >= 1,
    });
  return { normal: make(opacity), dim: make(opacity * DIM_FACTOR) };
}

/** A capsule along +Y from 0 to `length`, radius `r0` at the base tapering to `r1`. */
function taperedCapsule(length: number, r0: number, r1: number): LatheGeometry {
  const pts: Vector2[] = [];
  for (let i = 0; i <= CAP_STEPS; i++) {
    const a = -Math.PI / 2 + (i / CAP_STEPS) * (Math.PI / 2);
    pts.push(new Vector2(r0 * Math.cos(a), r0 * Math.sin(a)));
  }
  for (let i = 0; i <= CAP_STEPS; i++) {
    const a = (i / CAP_STEPS) * (Math.PI / 2);
    pts.push(new Vector2(r1 * Math.cos(a), length + r1 * Math.sin(a)));
  }
  return new LatheGeometry(pts, RADIAL_SEGMENTS);
}

function setOpacity(pair: MaterialPair, opacity: number): void {
  const transparent = opacity < 1;
  if (pair.normal.transparent !== transparent) {
    pair.normal.transparent = transparent;
    pair.normal.needsUpdate = true;
  }
  pair.normal.opacity = opacity;
  pair.dim.opacity = opacity * DIM_FACTOR;
}

export class SkeletonRig {
  readonly root = new Group();
  readonly pickables: Mesh[] = [];
  readonly count: number;

  private readonly bones: Group[] = [];
  private readonly capsules: (Mesh | null)[] = [];
  private readonly joints: Mesh[] = [];
  private readonly centreLines: (Line | null)[] = [];
  private readonly outlines: (Mesh | null)[] = [];
  private readonly jointOutlines: (Mesh | undefined)[] = [];
  private readonly jointPickers: (Mesh | undefined)[] = [];
  private readonly predictions: Mesh[] = [];
  private readonly styles: Style[] = [];
  private readonly fills: { solid: MaterialPair; inferred: MaterialPair; color: string; opacity: number }[] = [];
  private readonly regionColors: string[] = [];
  private readonly parents: number[] = [];
  private readonly lineMaterial: LineDashedMaterial;
  private readonly outlineMaterial: MeshStandardMaterial;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly index = new Map<string, number>();
  private dimmed = false;
  private solidAvatar = false;
  private selected = -1;
  private selectedJoint = -1;

  constructor(def: SkeletonDefinition, palette: Palette) {
    this.count = def.segments.length;
    this.lineMaterial = new LineDashedMaterial({
      color: palette.inferred,
      dashSize: DASH_M,
      gapSize: DASH_M,
    });
    this.outlineMaterial = new MeshStandardMaterial({
      color: palette.accent,
      side: BackSide,
      roughness: 1,
      metalness: 0,
    });
    this.disposables.push(this.lineMaterial, this.outlineMaterial);

    const jointGeometry = new SphereGeometry(
      1,
      RADIAL_SEGMENTS,
      RADIAL_SEGMENTS / 2,
    );
    const pickMaterial = new MeshBasicMaterial({ visible: false });
    const predictionMaterial = new MeshBasicMaterial({
      color: PREDICTION_COLOR, wireframe: true, depthWrite: false,
    });
    this.disposables.push(jointGeometry, pickMaterial, predictionMaterial);
    const up = new Vector3(0, 1, 0);

    def.segments.forEach((seg, i) => {
      const bone = new Group();
      bone.name = seg.id;
      const tail = new Vector3(...seg.tail_m);
      const length = tail.length();
      const r0 = Math.min(
        RADIUS_MAX_M,
        Math.max(RADIUS_MIN_M, length * RADIUS_PER_LENGTH),
      );

      const color = bodyColor(seg.id);
      const region = new Color(color);
      const solid = fill(region, 1);
      const inferred = fill(region, INFERRED_OPACITY);
      this.fills.push({ solid, inferred, color, opacity: 1 });
      this.regionColors.push(color);
      this.disposables.push(solid.normal, solid.dim, inferred.normal, inferred.dim);

      const joint = new Mesh(jointGeometry, solid.normal);
      joint.scale.setScalar(r0 * JOINT_RADIUS_FACTOR);
      joint.userData.selection = { kind: "segment", index: i };
      bone.add(joint);
      this.joints.push(joint);
      const prediction = new Mesh(jointGeometry, predictionMaterial);
      prediction.visible = false;
      prediction.scale.setScalar(r0 * 0.85);
      this.predictions.push(prediction);
      this.root.add(prediction);
      // Measurements live at the origin of the second segment in the joint definition.
      const measurement = def.joints.findIndex((entry) => entry.segments[1] === seg.id);
      if (measurement >= 0) {
        const picker = new Mesh(jointGeometry, pickMaterial);
        picker.scale.setScalar(r0 * 1.3);
        picker.userData.selection = { kind: "joint", index: measurement };
        bone.add(picker);
        this.jointPickers[i] = picker;
        this.pickables.push(picker);
        const ring = new Mesh(jointGeometry, this.outlineMaterial);
        ring.scale.setScalar(1.65);
        ring.renderOrder = 2;
        ring.visible = false;
        joint.add(ring);
        this.jointOutlines[measurement] = ring;
      } else {
        const picker = new Mesh(jointGeometry, pickMaterial);
        picker.scale.setScalar(r0 * 0.85);
        picker.userData.selection = joint.userData.selection;
        bone.add(picker);
        this.jointPickers[i] = picker;
        this.pickables.push(picker);
      }

      if (length > 0) {
        const radius = r0 * BONE_WIDTH_FACTOR;
        const geometry = taperedCapsule(length, radius, radius * DISTAL_TAPER);
        this.disposables.push(geometry);
        const capsule = new Mesh(geometry, solid.normal);
        capsule.quaternion.setFromUnitVectors(up, tail.clone().normalize());
        capsule.userData.selection = { kind: "segment", index: i };
        const outline = new Mesh(geometry, this.outlineMaterial);
        outline.scale.set(OUTLINE_SCALE, 1, OUTLINE_SCALE);
        outline.renderOrder = 2;
        outline.visible = false;
        capsule.add(outline);
        bone.add(capsule);
        this.capsules.push(capsule);
        this.outlines.push(outline);
        this.pickables.push(capsule);

        const lineGeometry = new BufferGeometry().setFromPoints([
          new Vector3(),
          tail,
        ]);
        this.disposables.push(lineGeometry);
        const line = new Line(lineGeometry, this.lineMaterial);
        line.computeLineDistances();
        line.visible = false;
        bone.add(line);
        this.centreLines.push(line);
      } else {
        this.capsules.push(null);
        this.outlines.push(null);
        this.centreLines.push(null);
      }

      bone.position.set(...seg.offset_m);
      this.index.set(seg.id, i);
      this.parents.push(this.index.get(seg.parent ?? "") ?? -1);
      this.bones.push(bone);
      this.styles.push("solid-derived");
      this.root.add(bone);
    });
  }

  /** Origin of a named segment in world metres (the rig root is the world), or null when hidden. */
  point(name: string, allowInferred = true): Vector3 | null {
    const i = this.index.get(name);
    if (!this.root.visible || i === undefined || this.styles[i] === "hidden") return null;
    const parent = this.styles[this.parents[i]!];
    const supported = this.styles[i] !== "inferred" || parent === "solid-measured" || parent === "solid-derived";
    return allowInferred || supported ? this.bones[i]!.position : null;
  }

  /** The drawn segment's frame (world position and orientation), or null when hidden or inferred. */
  bone(name: string): Group | null {
    const i = this.index.get(name);
    if (!this.root.visible || i === undefined) return null;
    const style = this.styles[i];
    return style === "solid-measured" || style === "solid-derived" ? this.bones[i]! : null;
  }

  setPalette(palette: Palette): void {
    this.outlineMaterial.color.copy(palette.accent);
    this.lineMaterial.color.copy(palette.inferred);
  }

  /** Applies a pose whose segments are index-aligned with the definition. */
  update(pose: SkeletonPose, mode: VisualizationMode = "anatomical"): void {
    const segs = pose.segments;
    for (let i = 0; i < this.count; i++) {
      const s = segs[i];
      if (s) {
        this.bones[i]!.position.set(...s.position_m);
        this.bones[i]!.quaternion.set(...s.rotation);
        const color = this.color(i, s, mode);
        const fill = this.fills[i]!;
        if (color !== fill.color) {
          fill.color = color;
          for (const pair of [fill.solid, fill.inferred]) {
            pair.normal.color.set(color);
            pair.dim.color.set(color);
          }
        }
        const tracked = s.provenance === "measured" || s.provenance === "derived";
        const opacity = mode === "confidence" && tracked ? confidenceOpacity(s.confidence) : 1;
        if (opacity !== fill.opacity) {
          fill.opacity = opacity;
          setOpacity(fill.solid, opacity);
        }
      }
      const style = s ? styleOf(s.provenance) : "hidden";
      if (style !== this.styles[i]) {
        this.styles[i] = style;
        this.applyStyle(i);
      }
    }
  }

  setPrediction(pose: SkeletonPose, previous: SkeletonPose | null, factor: number): void {
    for (let i = 0; i < this.count; i++) {
      const marker = this.predictions[i]!;
      const current = pose.segments[i];
      const prior = previous?.segments[i];
      marker.visible = false;
      if (!factor || !current || !prior || !canPredictSegment(current, prior)) continue;
      const [x, y, z] = current.position_m;
      const [px, py, pz] = prior.position_m;
      const dx = factor * (x - px), dy = factor * (y - py), dz = factor * (z - pz);
      const distance = Math.hypot(dx, dy, dz);
      if (distance < 0.01 || distance > 0.35) continue;
      marker.position.set(x + dx, y + dy, z + dz);
      marker.visible = true;
    }
  }

  setDimmed(dimmed: boolean): void {
    if (dimmed === this.dimmed) return;
    this.dimmed = dimmed;
    for (let i = 0; i < this.count; i++) this.applyStyle(i);
  }

  setSolidAvatar(visible: boolean): void {
    if (visible === this.solidAvatar) return;
    this.solidAvatar = visible;
    // Hide the fills at the material level so the selection outlines and pick targets still work.
    for (const { solid, inferred } of this.fills) {
      for (const pair of [solid, inferred]) {
        pair.normal.visible = pair.dim.visible = !visible;
      }
    }
    this.lineMaterial.visible = !visible;
    this.outlineMaterial.transparent = visible;
    this.outlineMaterial.opacity = visible ? 0.7 : 1;
    this.outlineMaterial.depthTest = this.outlineMaterial.depthWrite = !visible;
    this.outlineMaterial.needsUpdate = true;
  }

  setSelected(index: number, joint: number): void {
    if (index === this.selected && joint === this.selectedJoint) return;
    const prev = this.outlines[this.selected];
    if (prev) prev.visible = false;
    this.selected = index;
    const next = this.outlines[index];
    if (next) next.visible = true;
    const oldJoint = this.jointOutlines[this.selectedJoint];
    if (oldJoint) oldJoint.visible = false;
    this.selectedJoint = joint;
    const nextJoint = this.jointOutlines[joint];
    if (nextJoint) nextJoint.visible = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const d of this.disposables) d.dispose();
  }

  private color(i: number, segment: SegmentPose, mode: VisualizationMode): string {
    if (mode === "confidence") {
      const hasTracking = segment.provenance === "measured" || segment.provenance === "derived";
      return confidenceColor(hasTracking ? segment.confidence : null);
    }
    if (mode === "fusion") return fusionColor(segment);
    if (mode === "biomechanics") return BIOMECHANICS.pose;
    return this.regionColors[i]!;
  }

  private applyStyle(i: number): void {
    const style = this.styles[i]!;
    const visible = style !== "hidden";
    const capsule = this.capsules[i];
    const joint = this.joints[i]!;
    joint.visible = visible;
    const picker = this.jointPickers[i];
    if (picker) picker.visible = visible;
    if (capsule) capsule.visible = visible;
    const line = this.centreLines[i];
    if (line) line.visible = style === "inferred";
    if (!visible) return;
    const fill = this.fills[i]!;
    const pair = style === "inferred" ? fill.inferred : fill.solid;
    const material = this.dimmed ? pair.dim : pair.normal;
    joint.material = material;
    if (capsule) capsule.material = material;
  }
}
