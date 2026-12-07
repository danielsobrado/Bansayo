/**
 * Meshes for one skeleton revision. Built once from the `SkeletonDefinition`, then updated in
 * place from each pose: no allocation per frame.
 */
import {
  AxesHelper,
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
import type { SkeletonDefinition, SkeletonPose } from "@contracts";
import type { Palette } from "./palette";
import { bodyColor } from "../lib/bodyColors";

/** Length of the per-segment orientation axes, metres. */
const AXES_M = 0.09;

const INFERRED_OPACITY = 0.35;
const DIM_FACTOR = 0.35;
const RADIUS_PER_LENGTH = 0.06; // thin "bones" so the ghost avatar and segment axes read around them
const RADIUS_MIN_M = 0.008;
const RADIUS_MAX_M = 0.02;
const DISTAL_TAPER = 0.7;
const JOINT_RADIUS_FACTOR = 0.85;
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
      roughness: 0.85,
      metalness: 0,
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
  private readonly styles: Style[] = [];
  private readonly materials: Record<Exclude<Style, "hidden">, MaterialPair>;
  /** Region-coloured fills per segment and style; provenance still shows as opacity and dashes. */
  private readonly regionMaterials: Record<Exclude<Style, "hidden">, MaterialPair>[] = [];
  /** Local axes per segment, shown when its rotation is solved (IMU or fused), so rotation is visible. */
  private readonly axes: AxesHelper[] = [];
  private readonly lineMaterial: LineDashedMaterial;
  private readonly outlineMaterial: MeshStandardMaterial;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly index = new Map<string, number>();
  private dimmed = false;
  private selected = -1;
  private selectedJoint = -1;

  constructor(def: SkeletonDefinition, palette: Palette) {
    this.count = def.segments.length;
    this.materials = {
      "solid-measured": fill(palette.measured, 1),
      "solid-derived": fill(palette.derived, 1),
      inferred: fill(palette.inferred, INFERRED_OPACITY),
    };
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
    for (const pair of Object.values(this.materials))
      this.disposables.push(pair.normal, pair.dim);
    this.disposables.push(this.lineMaterial, this.outlineMaterial);

    const jointGeometry = new SphereGeometry(
      1,
      RADIAL_SEGMENTS,
      RADIAL_SEGMENTS / 2,
    );
    const pickMaterial = new MeshBasicMaterial({ visible: false });
    this.disposables.push(jointGeometry, pickMaterial);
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

      const joint = new Mesh(
        jointGeometry,
        this.materials["solid-derived"].normal,
      );
      joint.scale.setScalar(r0 * JOINT_RADIUS_FACTOR);
      joint.userData.selection = { kind: "segment", index: i };
      bone.add(joint);
      this.joints.push(joint);
      this.pickables.push(joint);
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
        ring.visible = false;
        joint.add(ring);
        this.jointOutlines[measurement] = ring;
      }

      if (length > 0) {
        const geometry = taperedCapsule(length, r0, r0 * DISTAL_TAPER);
        this.disposables.push(geometry);
        const capsule = new Mesh(
          geometry,
          this.materials["solid-derived"].normal,
        );
        capsule.quaternion.setFromUnitVectors(up, tail.clone().normalize());
        capsule.userData.selection = { kind: "segment", index: i };
        const outline = new Mesh(geometry, this.outlineMaterial);
        outline.scale.set(OUTLINE_SCALE, 1, OUTLINE_SCALE);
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

      const region = new Color(bodyColor(seg.id));
      const pairs = {
        "solid-measured": fill(region, 1),
        "solid-derived": fill(region, 1),
        inferred: fill(region, INFERRED_OPACITY),
      };
      for (const pair of Object.values(pairs)) this.disposables.push(pair.normal, pair.dim);
      this.regionMaterials.push(pairs);
      joint.material = pairs["solid-derived"].normal;
      if (this.capsules[i]) this.capsules[i]!.material = pairs["solid-derived"].normal;
      const axes = new AxesHelper(AXES_M);
      axes.visible = true; // matches the initial "solid-derived" style; applyStyle keeps it in sync
      this.disposables.push(axes);
      bone.add(axes);
      this.axes.push(axes);

      bone.position.set(...seg.offset_m);
      this.index.set(seg.id, i);
      this.bones.push(bone);
      this.styles.push("solid-derived");
      this.root.add(bone);
    });
  }

  /** Origin of a named segment in world metres (the rig root is the world), or null when hidden. */
  point(name: string): Vector3 | null {
    const i = this.index.get(name);
    return this.root.visible && i !== undefined && this.styles[i] !== "hidden" ? this.bones[i]!.position : null;
  }

  setPalette(palette: Palette): void {
    this.outlineMaterial.color.copy(palette.accent);
    this.lineMaterial.color.copy(palette.inferred);
    const colors = {
      "solid-measured": palette.measured, "solid-derived": palette.derived, inferred: palette.inferred,
    };
    for (const style of ["solid-measured", "solid-derived", "inferred"] as const) {
      this.materials[style].normal.color.copy(colors[style]);
      this.materials[style].dim.color.copy(colors[style]);
    }
  }

  /** Applies a pose whose segments are index-aligned with the definition. */
  update(pose: SkeletonPose): void {
    const segs = pose.segments;
    for (let i = 0; i < this.count; i++) {
      const s = segs[i];
      if (!s) continue;
      const bone = this.bones[i]!;
      const p = s.position_m;
      const q = s.rotation;
      bone.position.set(p[0], p[1], p[2]);
      bone.quaternion.set(q[0], q[1], q[2], q[3]);
      const style = styleOf(s.provenance);
      if (style !== this.styles[i]) {
        this.styles[i] = style;
        this.applyStyle(i);
      }
    }
  }

  setDimmed(dimmed: boolean): void {
    if (dimmed === this.dimmed) return;
    this.dimmed = dimmed;
    for (let i = 0; i < this.count; i++) this.applyStyle(i);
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
    this.axes[i]!.visible = style === "solid-measured" || style === "solid-derived";
    if (!visible) return;
    const pair = this.regionMaterials[i]![style];
    const material = this.dimmed ? pair.dim : pair.normal;
    joint.material = material;
    if (capsule) capsule.material = material;
  }
}
